import type { DailyBalance } from "../domain/balances/forward.ts";
import type { IsoDate } from "../domain/dates.ts";
import type { CashFlow, FlowInput } from "../domain/performance/flows.ts";
import type { Anomaly, ValuationCoverage, ValuationHistory } from "../domain/performance/twr.ts";
import type { ServiceDeps } from "./deps.ts";

import { holdsSecurities } from "@archant/data/account-types";
import type { MinorUnits } from "@archant/data/money";
import { toMinorUnits } from "@archant/data/money";

import { daysBetween, maxDate, minDate, today } from "../domain/dates.ts";
import { envelopeOf, flowOf, flowsByDay } from "../domain/performance/flows.ts";
import { capitalized, DAYS_PER_YEAR, moneyWeightedReturn } from "../domain/performance/mwr.ts";
import {
	anomalies,
	coverageStart,
	timeWeightedReturn,
	valuationCoverage,
	valuedOn,
} from "../domain/performance/twr.ts";
import { requireAccount } from "./account-access.ts";
import { getAccount } from "./accounts.ts";
import { balancesBetween, historyStartOf, openingAnchorOf } from "./ledger/balances.ts";
import {
	accountHoldingsSpan,
	accountValuationDays,
	performanceMovements,
	performanceTradeFees,
} from "./ledger/performance.ts";

/** One day of the chart: what the account was worth and what had been put into it. */
type PerformancePoint = {
	date: IsoDate;
	value: MinorUnits;
	/** The capital invested by that day, before its market moves. */
	invested: MinorUnits;
};

/** One year of the account's life, as the tab's table reads it. */
type PerformanceYear = {
	year: number;
	contributions: MinorUnits;
	withdrawals: MinorUnits;
	fees: MinorUnits;
	/** At the year's last day; `null` when that close was not valued. */
	value: MinorUnits | null;
	/** `null` when either end of the year was not valued. */
	gain: MinorUnits | null;
};

type PerformanceFees = {
	total: MinorUnits;
	perYear: MinorUnits;
	/** Fees a year, as a percentage of the average value held. */
	shareOfCapital: number | null;
	/** What the money earned before the fees, per year. */
	grossMwr: number | null;
	/** The points of return the fees took, `grossMwr − mwr`. */
	pointsLost: number | null;
	/** The value the account would hold had it never paid them. */
	eurosLost: MinorUnits;
	/** Taxes paid on the way out, kept apart: they are not a cost of holding. */
	tax: MinorUnits;
};

type PerformanceCoverage = {
	/** For how much of the period the balance was revalued, not just moved by its entries. */
	valuation: ValuationCoverage;
	/** The first valuation of the period, `null` when it holds none. */
	since: IsoDate | null;
	/** The days that jumped without a movement behind them. */
	anomalies: Anomaly[];
	contributionCount: number;
	withdrawalCount: number;
	/** Dividends and interest the portfolio earned, already inside the value. */
	income: MinorUnits;
};

export type AccountPerformanceData = {
	accountId: string;
	currency: string;
	from: IsoDate;
	to: IsoDate;
	/** The span in years, for « en 2,2 ans ». */
	years: number;
	value: MinorUnits;
	investedCapital: MinorUnits;
	/** What crossed the border inwards, and outwards, as positive magnitudes. */
	contributions: MinorUnits;
	withdrawals: MinorUnits;
	/** The average of the daily value, the fee rate's denominator. */
	averageCapital: MinorUnits;
	/** `null` when no contribution was ever recorded: the account's basis is unknown. */
	gain: MinorUnits | null;
	gainPercent: number | null;
	/** The annual rate the household's money earned, fees taken. */
	mwr: number | null;
	/** The annual rate the portfolio itself earned, fees taken; `null` when no valuation carries it. */
	twr: number | null;
	fees: PerformanceFees;
	coverage: PerformanceCoverage;
	annual: PerformanceYear[];
	points: PerformancePoint[];
};

/** A movement on its day, as the envelope sorts it. */
type Movement = FlowInput & { date: IsoDate };

/** A percentage with two decimals, `null` when the denominator cannot carry one. */
const percentOf = (part: number, whole: number): number | null =>
	whole <= 0 ? null : Math.round((part / whole) * 10_000) / 100;

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** A list of flows added up, which is what any total here is. */
const total = (flows: readonly CashFlow[]): MinorUnits =>
	toMinorUnits(flows.reduce((sum, flow) => sum + flow.amount, 0));

/**
 * Sure's « Performance » of an investment account: what it is worth, what was
 * put into it, what it gained a year, and what the fees took.
 *
 * Everything is computed here, from the stored entries and trades, on every
 * request: nothing is materialised, so a new transaction, a re-categorised one,
 * an activity label or a fresh snapshot changes the answer on the next load.
 *
 * The balance series is the authority for value, as it is on the account's
 * chart: a position priced from a provider can disagree with the broker's own
 * valuation, and the ledger follows the broker.
 */
export async function accountPerformance(
	deps: ServiceDeps,
	accountId: string,
): Promise<AccountPerformanceData> {
	await requireAccount(deps, accountId, "read");
	const account = await getAccount(deps, accountId);
	const start = await historyStartOf(deps.db, accountId, account.openingDate);
	const to = maxDate(start, today(deps.timeZone));
	const securities = holdsSecurities(account.type);
	const [points, read, tradeFees, opening, stated, held] = await Promise.all([
		balancesBetween(deps, accountId, start, to),
		performanceMovements(deps, accountId, start, to, securities),
		performanceTradeFees(deps, accountId, start, to),
		openingAnchorOf(deps, accountId),
		accountValuationDays(deps, accountId, start, to),
		accountHoldingsSpan(deps, accountId),
	]);
	const valuations: ValuationHistory = { stated, held };
	// The opening anchor is the capital the account started with, not a
	// valuation: leaving it out would count its whole balance as a gain.
	const openingFlow: Movement[] =
		opening === null || opening.balance === 0
			? []
			: [
					{
						date: maxDate(opening.date, start),
						amount: opening.balance,
						holdsSecurities: securities,
						investmentActivityLabel: null,
						transferKind: null,
						categoryName: null,
						label: "Opening balance",
					},
				];
	const movements: Movement[] = [...openingFlow, ...read];
	const envelope = envelopeOf(movements);
	const fees: CashFlow[] = [
		...envelope.fees,
		...tradeFees.map((fee) => ({ date: fee.date, amount: fee.amount })),
	];
	const feesPaid = total(fees);
	const value = points.at(-1)?.balance ?? toMinorUnits(0);
	const years = daysBetween(start, to) / DAYS_PER_YEAR;
	const netInvested = toMinorUnits(envelope.contributions - envelope.withdrawals);
	// An account nothing was ever paid into has no basis to measure a gain
	// against: its whole value would read as one, as « Ferme en vie » did.
	const gain = envelope.contributionCount === 0 ? null : toMinorUnits(value - netInvested);
	const mwr = moneyWeightedReturn(envelope.external, to, value);
	const grossMwr = mwr === null ? null : moneyWeightedReturn(envelope.external, to, value, fees);
	const averageCapital = averageBalance(points);
	const valuation = valuationCoverage(valuations, start, to);

	return {
		accountId,
		currency: account.currency,
		from: start,
		to,
		years,
		value,
		investedCapital: netInvested,
		contributions: envelope.contributions,
		withdrawals: envelope.withdrawals,
		averageCapital,
		gain,
		gainPercent: gain === null ? null : percentOf(gain, netInvested),
		mwr,
		// Without a revaluation in the window, the balance between two flows is
		// their sum, and a time-weighted rate would describe the calendar; with
		// no contribution ever recorded, the balance appeared from nowhere and
		// the portfolio has no measured life either.
		twr:
			envelope.contributionCount > 0 && valuedOn(valuations, to)
				? timeWeightedReturn(points, envelope.external)
				: null,
		fees: {
			total: feesPaid,
			perYear: toMinorUnits(years <= 0 ? 0 : Math.round(feesPaid / years)),
			shareOfCapital:
				averageCapital === 0 || years <= 0
					? null
					: Math.round((feesPaid / averageCapital / years) * 10_000) / 100,
			grossMwr,
			pointsLost:
				grossMwr === null || mwr === null ? null : Math.round((grossMwr - mwr) * 100) / 100,
			eurosLost: capitalized(fees, to, (grossMwr ?? 0) / 100),
			tax: envelope.tax,
		},
		coverage: {
			valuation,
			// A date beside "none" would name a coverage the figures do not have.
			since: valuation === "none" ? null : coverageStart(valuations, start),
			// The account's own transactions, trades left out: a trade moves the cash
			// and the holdings alike, so the balance keeps still.
			anomalies: anomalies(
				points,
				read.map((movement) => ({ date: movement.date, amount: movement.amount })),
				stated,
			),
			contributionCount: envelope.contributionCount,
			withdrawalCount: envelope.withdrawalCount,
			income: envelope.income,
		},
		annual: annualYears(movements, fees, points, envelope.external, start, to, valuations),
		points: investedPoints(points, envelope.external),
	};
}

/** The capital put in by each day, so the chart can draw it against the value. */
function investedPoints(
	points: readonly DailyBalance[],
	external: readonly CashFlow[],
): PerformancePoint[] {
	const flows = flowsByDay(external);
	let invested = 0;

	return points.map((point) => {
		invested += flows.get(point.date) ?? 0;

		return { date: point.date, value: point.balance, invested: toMinorUnits(invested) };
	});
}

/** The mean of the daily balances, which the fee rate is read against. */
function averageBalance(points: readonly DailyBalance[]): MinorUnits {
	if (points.length === 0) {
		return toMinorUnits(0);
	}

	const balances = points.reduce((running, point) => running + point.balance, 0);

	return toMinorUnits(Math.round(balances / points.length));
}

/**
 * One row per calendar year of the account's life. A year is valued when a
 * valuation landed at its close: a broker that last restated the balance two
 * years ago leaves its year's gain unknown, and the table says so rather than
 * reading a zero off a balance that only counted the flows.
 */
function annualYears(
	movements: readonly Movement[],
	fees: readonly CashFlow[],
	points: readonly DailyBalance[],
	external: readonly CashFlow[],
	from: IsoDate,
	to: IsoDate,
	valuations: ValuationHistory,
): PerformanceYear[] {
	const balances = new Map(points.map((point) => [point.date, point.balance]));
	const flows = flowsByDay(external);

	const rows: PerformanceYear[] = [];
	let startValue = toMinorUnits(0);
	let startValued = true;

	for (let year = yearOf(from); year <= yearOf(to); year += 1) {
		const end = minDate(`${year}-12-31`, to);
		const inYear = (date: IsoDate) => yearOf(date) === year;
		const contributions = total(
			movements
				.filter((movement) => inYear(movement.date) && flowOf(movement) === "contribution")
				.map((movement) => ({ date: movement.date, amount: movement.amount })),
		);
		const withdrawals = total(
			movements
				.filter((movement) => inYear(movement.date) && flowOf(movement) === "withdrawal")
				.map((movement) => ({ date: movement.date, amount: toMinorUnits(movement.amount * -1) })),
		);
		const paid = total(fees.filter((fee) => inYear(fee.date)));
		const close = balances.get(end);
		const closeValued = close !== undefined && valuedOn(valuations, end);
		const netFlow = [...flows]
			.filter(([date]) => inYear(date) && date <= end)
			.reduce((sum, [, amount]) => sum + amount, 0);
		rows.push({
			year,
			contributions,
			withdrawals,
			fees: paid,
			value: closeValued ? close : null,
			gain: closeValued && startValued ? toMinorUnits((close ?? 0) - startValue - netFlow) : null,
		});

		if (close !== undefined) {
			startValue = close;
		}

		startValued = closeValued;
	}

	return rows;
}
