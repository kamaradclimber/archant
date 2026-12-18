import type { ExchangeRateProvider } from "../connectors/exchange-rates/frankfurter.ts";
import type { IsoDate } from "../domain/dates.ts";
import type { ErrorCode } from "../lib/errors.ts";
import type { Logger } from "../lib/logger.ts";
import type { ServiceDeps } from "./deps.ts";

import { and, asc, eq, inArray, max, ne } from "drizzle-orm";

import type { Rate } from "@archant/data/exchange-rates";
import { convertAmountBigInt, invertRate } from "@archant/data/exchange-rates";
import type { MinorUnits } from "@archant/data/money";
import { isCurrencyCode, toMinorUnits } from "@archant/data/money";
import { accounts } from "@archant/data/schema/accounts";
import { budgets } from "@archant/data/schema/budgets";
import { exchangeRates } from "@archant/data/schema/exchange-rates";
import { goals } from "@archant/data/schema/goals";
import { recurringTransactions } from "@archant/data/schema/recurring-transactions";
import { settings } from "@archant/data/schema/settings";

import {
	EXCHANGE_RATE_PROVIDER_IDS,
	createFrankfurterProvider,
} from "../connectors/exchange-rates/frankfurter.ts";
import { maxDate, minDate, startOfDay, today } from "../domain/dates.ts";
import { AppError } from "../lib/errors.ts";
import { LEASE_MS, codeOf } from "./bank-connections.ts";
import { oldestLedgerEntryDate } from "./ledger/queries.ts";
import { getReportingCurrency } from "./settings.ts";

/** What exchange-rate fetching and conversion need. */
export type ExchangeRateDeps = ServiceDeps & {
	logger: Logger;
	/** `EXCHANGE_RATE_API_URL`. */
	exchangeRateApiUrl: string;
};

/** The `settings` row that turns exchange-rate fetching on, holding the provider's id. */
const RATE_PROVIDER_SETTING = "exchange_rate_provider";

const STARTED = "exchange_rates_started_at";
const FINISHED = "exchange_rates_finished_at";
const UPDATED = "exchange_rates_updated_at";
const LAST_ERROR = "exchange_rates_last_error";

/** Frankfurter's earliest ECB reference rates. */
const PROVIDER_EARLIEST_DATE: IsoDate = "1999-01-04";

/** What « Réglages › Placements » shows for exchange rates. */
export type ExchangeRateStatus = {
	enabled: boolean;
	host: string;
	lastUpdatedAt: number | null;
	lastError: string | null;
	updating: boolean;
};

type RateSeries = { dates: IsoDate[]; rates: Rate[] };

/**
 * The household's exchange rates loaded once per request, carrying the
 * latest quote on or before each day. Every amount converted to the
 * reporting currency goes through one of these, never through a float.
 */
export type RateBook = {
	/** The reporting currency every conversion yields. */
	base: string;
	/** True once at least one foreign currency has a stored rate. */
	foreign: boolean;
	/** Whether `currency` is the base or has a stored rate. */
	has: (currency: string) => boolean;
	/** The latest stored rate on or before `date`, or `null` when none exists. */
	rateOn: (currency: string, date: IsoDate) => Rate | null;
	convert: (amount: MinorUnits, currency: string, date: IsoDate) => MinorUnits;
	convertBigInt: (amount: bigint, currency: string, date: IsoDate) => bigint;
};

function rateBook(base: string, series: ReadonlyMap<string, RateSeries>): RateBook {
	const rateOn = (currency: string, date: IsoDate): Rate | null => {
		const found = series.get(currency);

		if (found === undefined) {
			return null;
		}

		// Latest date <= target; before the first quote, use the earliest one.
		let low = 0;
		let high = found.dates.length - 1;

		while (low < high) {
			const middle = Math.ceil((low + high) / 2);

			if (found.dates[middle]! <= date) {
				low = middle;
			} else {
				high = middle - 1;
			}
		}

		return found.dates[low]! <= date ? found.rates[low]! : found.rates[0]!;
	};
	const has = (currency: string) => currency === base || series.has(currency);
	const convertBigInt = (amount: bigint, currency: string, date: IsoDate): bigint => {
		if (currency === base) {
			return amount;
		}

		const rate = rateOn(currency, date);

		if (rate === null) {
			throw new RangeError(`No exchange rate is stored for ${currency}.`);
		}

		return convertAmountBigInt(amount, currency, base, rate);
	};

	return {
		base,
		foreign: series.size > 0,
		has,
		rateOn,
		convert: (amount, currency, date) =>
			currency === base
				? amount
				: toMinorUnits(Number(convertBigInt(BigInt(amount), currency, date))),
		convertBigInt,
	};
}

/**
 * Loads the stored rates from `base` to `currencies` (all when omitted). A
 * list without foreign currencies returns an empty book without a query.
 */
export async function loadRates(
	db: Pick<ServiceDeps["db"], "select">,
	base: string,
	currencies?: readonly string[],
): Promise<RateBook> {
	if (currencies !== undefined) {
		const foreign = [...new Set(currencies.filter((currency) => currency !== base))];

		if (foreign.length === 0) {
			return rateBook(base, new Map());
		}

		const rows = await db
			.select({
				currency: exchangeRates.currency,
				date: exchangeRates.date,
				rate: exchangeRates.rate,
			})
			.from(exchangeRates)
			.where(and(eq(exchangeRates.baseCurrency, base), inArray(exchangeRates.currency, foreign)))
			.orderBy(asc(exchangeRates.currency), asc(exchangeRates.date));

		return bookOf(base, rows);
	}

	const rows = await db
		.select({
			currency: exchangeRates.currency,
			date: exchangeRates.date,
			rate: exchangeRates.rate,
		})
		.from(exchangeRates)
		.where(eq(exchangeRates.baseCurrency, base))
		.orderBy(asc(exchangeRates.currency), asc(exchangeRates.date));

	return bookOf(base, rows);
}

function bookOf(
	base: string,
	rows: readonly { currency: string; date: IsoDate; rate: Rate }[],
): RateBook {
	const series = new Map<string, RateSeries>();

	for (const row of rows) {
		const found = series.get(row.currency) ?? { dates: [], rates: [] };

		found.dates.push(row.date);
		found.rates.push(row.rate);
		series.set(row.currency, found);
	}

	return rateBook(base, series);
}

/** The book when at least one counted account is foreign, else `undefined` for the fast path. */
export function conversionOf(
	rates: RateBook,
	accountRows: readonly { currency: string }[],
): RateBook | undefined {
	return accountRows.some((account) => account.currency !== rates.base) ? rates : undefined;
}

/** The provider price fetching is turned on with, `null` while it is off. */
export async function enabledRateProvider(
	deps: Pick<ExchangeRateDeps, "db" | "exchangeRateApiUrl">,
): Promise<ExchangeRateProvider | null> {
	const row = await deps.db
		.select({ value: settings.value })
		.from(settings)
		.where(eq(settings.key, RATE_PROVIDER_SETTING))
		.get();
	const id = EXCHANGE_RATE_PROVIDER_IDS.find((known) => known === row?.value);

	return id === undefined ? null : createFrankfurterProvider({ apiUrl: deps.exchangeRateApiUrl });
}

type RunState = {
	provider: string | null;
	startedAt: number | null;
	finishedAt: number | null;
	updatedAt: number | null;
	lastError: string | null;
};

async function runState(db: Pick<ServiceDeps["db"], "select">): Promise<RunState> {
	const rows = await db
		.select({ key: settings.key, value: settings.value })
		.from(settings)
		.where(inArray(settings.key, [RATE_PROVIDER_SETTING, STARTED, FINISHED, UPDATED, LAST_ERROR]));
	const value = (key: string) => rows.find((row) => row.key === key)?.value ?? null;
	const time = (key: string) => {
		const text = value(key);

		return text === null ? null : Number(text);
	};

	return {
		provider: value(RATE_PROVIDER_SETTING),
		startedAt: time(STARTED),
		finishedAt: time(FINISHED),
		updatedAt: time(UPDATED),
		lastError: value(LAST_ERROR),
	};
}

function isHeld({ startedAt, finishedAt }: RunState, now: number): boolean {
	return (
		startedAt !== null &&
		(finishedAt === null || startedAt > finishedAt) &&
		startedAt >= now - LEASE_MS
	);
}

function startedToday(
	deps: Pick<ExchangeRateDeps, "timeZone">,
	{ startedAt }: RunState,
	now: number,
): boolean {
	return startedAt !== null && startedAt >= startOfDay(deps.timeZone, now);
}

export async function exchangeRateStatus(deps: ExchangeRateDeps): Promise<ExchangeRateStatus> {
	const state = await runState(deps.db);

	return {
		enabled: (await enabledRateProvider(deps)) !== null,
		host: new URL(deps.exchangeRateApiUrl).host,
		lastUpdatedAt: state.updatedAt,
		lastError: state.lastError,
		updating: isHeld(state, Date.now()),
	};
}

export async function setExchangeRatesEnabled(
	deps: ExchangeRateDeps,
	enabled: boolean,
): Promise<ExchangeRateStatus> {
	if (enabled) {
		await deps.db
			.insert(settings)
			.values({
				key: RATE_PROVIDER_SETTING,
				value: "frankfurter",
				updatedAt: Date.now(),
			})
			.onConflictDoUpdate({
				target: settings.key,
				set: { value: "frankfurter", updatedAt: Date.now() },
			});
	} else {
		await deps.db.delete(settings).where(eq(settings.key, RATE_PROVIDER_SETTING));
	}

	deps.logger.info({ enabled }, "exchange-rate fetching changed");

	return exchangeRateStatus(deps);
}

type Lease = "taken" | "disabled" | "held" | "done";

async function takeLease(deps: ExchangeRateDeps, now: number, daily: boolean): Promise<Lease> {
	return deps.db.transaction(
		async (tx) => {
			const state = await runState(tx);

			if (state.provider === null) {
				return "disabled";
			}

			if (isHeld(state, now)) {
				return "held";
			}

			if (daily && startedToday(deps, state, now)) {
				return "done";
			}

			await tx
				.insert(settings)
				.values({ key: STARTED, value: String(now), updatedAt: now })
				.onConflictDoUpdate({
					target: settings.key,
					set: { value: String(now), updatedAt: now },
				});

			return "taken";
		},
		{ behavior: "immediate" },
	);
}

/** Every currency the household stores in besides its reporting currency. */
async function neededCurrencies(
	db: Pick<ServiceDeps["db"], "select" | "selectDistinct">,
	base: string,
): Promise<string[]> {
	const lists = await Promise.all([
		db.selectDistinct({ currency: accounts.currency }).from(accounts),
		db.selectDistinct({ currency: goals.currency }).from(goals),
		db.selectDistinct({ currency: budgets.currency }).from(budgets),
		db.selectDistinct({ currency: recurringTransactions.currency }).from(recurringTransactions),
	]);

	return [
		...new Set(
			lists
				.flatMap((rows) => rows.map((row) => row.currency))
				.filter((currency) => currency !== base && isCurrencyCode(currency)),
		),
	].toSorted();
}

async function fetchRates(
	deps: ExchangeRateDeps,
	provider: ExchangeRateProvider,
	base: string,
	day: IsoDate,
): Promise<{ written: number; from: IsoDate | null; to: IsoDate | null }> {
	const currencies = await neededCurrencies(deps.db, base);

	if (currencies.length === 0) {
		return { written: 0, from: null, to: null };
	}

	const stored = await deps.db
		.select({ currency: exchangeRates.currency, last: max(exchangeRates.date) })
		.from(exchangeRates)
		.where(and(eq(exchangeRates.baseCurrency, base), inArray(exchangeRates.currency, currencies)))
		.groupBy(exchangeRates.currency);
	const lastByCurrency = new Map(stored.map((row) => [row.currency, row.last]));
	const due = currencies.filter((currency) => (lastByCurrency.get(currency) ?? "") < day);

	if (due.length === 0) {
		return { written: 0, from: null, to: null };
	}

	const oldest = maxDate(
		(await oldestLedgerEntryDate(deps.db)) ?? today("UTC"),
		PROVIDER_EARLIEST_DATE,
	);
	const from = due
		.map((currency) => lastByCurrency.get(currency) ?? oldest)
		.reduce((earliest, date) => minDate(earliest, date));
	const quotes = await provider.dailyRates({ base, currencies: due, from, to: day });
	const now = Date.now();
	const rows = quotes.map((quote) => ({
		baseCurrency: base,
		currency: quote.currency,
		date: quote.date,
		// The provider quotes units of the foreign currency per base unit;
		// storage is the inverse, base units per foreign unit (AD-6).
		rate: invertRate(quote.rate),
		source: "provider" as const,
		updatedAt: now,
	}));

	await deps.db.transaction(
		async (tx) => {
			await rows.reduce<Promise<void>>(async (previous, row) => {
				await previous;
				await tx
					.insert(exchangeRates)
					.values(row)
					.onConflictDoUpdate({
						target: [exchangeRates.baseCurrency, exchangeRates.currency, exchangeRates.date],
						set: { rate: row.rate, source: row.source, updatedAt: now },
						setWhere: ne(exchangeRates.source, "manual"),
					});
			}, Promise.resolve());
		},
		{ behavior: "immediate" },
	);

	return { written: rows.length, from, to: day };
}

async function finish(
	deps: ExchangeRateDeps,
	{ code, startedAt, written }: { code: ErrorCode | null; startedAt: number; written: number },
): Promise<void> {
	const now = Date.now();

	try {
		await deps.db.transaction(
			async (tx) => {
				const values: Record<string, string> = {
					[FINISHED]: String(now),
					...(code === null ? { [UPDATED]: String(now) } : { [LAST_ERROR]: code }),
				};

				await Object.entries(values).reduce<Promise<void>>(async (previous, [key, value]) => {
					await previous;
					await tx
						.insert(settings)
						.values({ key, value, updatedAt: now })
						.onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now } });
				}, Promise.resolve());

				if (code === null) {
					await tx.delete(settings).where(eq(settings.key, LAST_ERROR));
				}
			},
			{ behavior: "immediate" },
		);
	} catch (error) {
		deps.logger.error({ code: codeOf(error) }, "exchange-rate update failed to finish");
	}

	deps.logger.info({ written, durationMs: now - startedAt, code }, "exchange rates updated");
}

async function run(
	deps: ExchangeRateDeps,
	provider: ExchangeRateProvider,
	startedAt: number,
): Promise<void> {
	const day = today(deps.timeZone, new Date(startedAt));
	let code: ErrorCode | null = null;
	let written = 0;

	try {
		const base = await getReportingCurrency(deps.db);

		written = (await fetchRates(deps, provider, base, day)).written;
	} catch (error) {
		code = codeOf(error);
	}

	await finish(deps, { code, startedAt, written });
}

export async function updateExchangeRates(deps: ExchangeRateDeps): Promise<ExchangeRateStatus> {
	const provider = await enabledRateProvider(deps);
	const now = Date.now();
	const lease = provider === null ? "disabled" : await takeLease(deps, now, false);

	if (provider === null || lease === "disabled") {
		throw new AppError("EXCHANGE_RATES_DISABLED", "Exchange-rate fetching is off.");
	}

	if (lease !== "taken") {
		throw new AppError(
			"EXCHANGE_RATE_UPDATE_IN_PROGRESS",
			"Exchange rates are already being updated.",
		);
	}

	await run(deps, provider, now);

	return exchangeRateStatus(deps);
}

export type DailyExchangeRateRun = { run: () => Promise<void> };

export async function startDailyExchangeRates(
	deps: ExchangeRateDeps,
): Promise<DailyExchangeRateRun | null> {
	const provider = await enabledRateProvider(deps);

	if (provider === null) {
		return null;
	}

	const now = Date.now();
	const state = await runState(deps.db);

	if (isHeld(state, now) || startedToday(deps, state, now)) {
		return null;
	}

	return (await takeLease(deps, now, true)) === "taken"
		? { run: () => run(deps, provider, now) }
		: null;
}
