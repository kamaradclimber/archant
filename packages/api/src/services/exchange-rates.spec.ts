import type { TempDatabase } from "../testing/temp-database.ts";
import type { ExchangeRateDeps } from "./exchange-rates.ts";

import { eq } from "drizzle-orm";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toRate } from "@archant/data/exchange-rates";
import type { CurrencyCode } from "@archant/data/money";
import { toMinorUnits } from "@archant/data/money";
import { exchangeRates } from "@archant/data/schema/exchange-rates";
import { settings } from "@archant/data/schema/settings";

import { server } from "../../vitest.setup.ts";
import { createLogger } from "../lib/logger.ts";
import { createTempDatabase } from "../testing/temp-database.ts";
import {
	conversionOf,
	enabledRateProvider,
	exchangeRateStatus,
	loadRates,
	setExchangeRatesEnabled,
	startDailyExchangeRates,
	updateExchangeRates,
} from "./exchange-rates.ts";
import { createAccount } from "./ledger/accounts.ts";

const API = "https://rates.example.test/v1";
const NOW = Date.parse("2026-09-21T10:00:00Z");

let temp: TempDatabase;

const deps = (): ExchangeRateDeps => ({
	db: temp.db,
	timeZone: "Europe/Paris",
	logger: createLogger("silent"),
	exchangeRateApiUrl: API,
});

beforeEach(async () => {
	temp = await createTempDatabase();
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
});

afterEach(async () => {
	vi.useRealTimers();
	await temp.dispose();
});

afterAll(() => {
	vi.useRealTimers();
});

async function seedRate(currency: CurrencyCode, date: string, value: number) {
	await temp.db.insert(exchangeRates).values({
		baseCurrency: "EUR",
		currency,
		date,
		rate: toRate(value),
		source: "manual",
		updatedAt: NOW,
	});
}

async function openForeign(currency: CurrencyCode = "USD") {
	return createAccount(
		{ db: temp.db, timeZone: "Europe/Paris" },
		{
			name: "Compte dollars",
			type: "depository",
			subtype: "checking",
			currency,
			openingBalance: toMinorUnits(0),
			openingDate: "2026-09-01",
		},
		{ origin: "user" },
	);
}

function mockRates(
	handler: (url: URL) => Response | Promise<Response> = () =>
		HttpResponse.json({
			base: "EUR",
			rates: {
				"2026-09-18": { USD: 1.25 },
				"2026-09-21": { USD: 1.25 },
			},
		}),
) {
	const requests: string[] = [];

	server.use(
		http.get(`${API}/*`, async ({ request }) => {
			const url = new URL(request.url);
			requests.push(url.pathname);

			return handler(url);
		}),
	);

	return requests;
}

describe("rate books", () => {
	it("is the identity without a foreign currency and converts at the latest earlier quote", async () => {
		const identity = await loadRates(temp.db, "EUR");

		expect(identity).toMatchObject({ base: "EUR", foreign: false });
		expect(identity.has("EUR")).toBe(true);
		expect(identity.has("USD")).toBe(false);
		expect(identity.rateOn("USD", "2026-09-21")).toBeNull();
		expect(identity.convert(toMinorUnits(1234), "EUR", "2026-09-21")).toBe(1234);
		expect(identity.convertBigInt(1234n, "EUR", "2026-09-21")).toBe(1234n);
		expect(() => identity.convert(toMinorUnits(1), "USD", "2026-09-21")).toThrow(RangeError);

		await seedRate("USD", "2026-09-10", 500_000_000);
		await seedRate("USD", "2026-09-20", 400_000_000);
		await seedRate("JPY", "2026-09-15", 6_250_000);

		const rates = await loadRates(temp.db, "EUR", ["EUR", "USD", "JPY"]);
		expect(rates).toMatchObject({ base: "EUR", foreign: true });
		expect(rates.has("USD")).toBe(true);
		expect(rates.has("GBP")).toBe(false);
		// Before the first quote, the earliest one carries backward.
		expect(rates.convert(toMinorUnits(1000), "USD", "2026-09-01")).toBe(500);
		// A date between quotes takes the earlier one.
		expect(rates.convert(toMinorUnits(1000), "USD", "2026-09-19")).toBe(500);
		expect(rates.convert(toMinorUnits(1000), "USD", "2026-09-20")).toBe(400);
		expect(rates.convert(toMinorUnits(1000), "USD", "2026-09-30")).toBe(400);
		expect(rates.convert(toMinorUnits(1000), "JPY", "2026-09-15")).toBe(625);
		expect(rates.convertBigInt(1001n, "USD", "2026-09-20")).toBe(400n);
		expect(rates.rateOn("USD", "2026-09-10")).toBe(500_000_000);
		expect(rates.rateOn("GBP", "2026-09-10")).toBeNull();
		expect(() => rates.convert(toMinorUnits(1), "GBP", "2026-09-10")).toThrow(RangeError);

		// A narrow list leaves the other currencies out, and an empty foreign list
		// answers without reading the table.
		expect((await loadRates(temp.db, "EUR", ["EUR"])).foreign).toBe(false);
		expect((await loadRates(temp.db, "EUR", ["USD"])).has("JPY")).toBe(false);

		expect(conversionOf(rates, [{ currency: "EUR" }])).toBeUndefined();
		expect(conversionOf(rates, [{ currency: "EUR" }, { currency: "USD" }])).toBe(rates);
	});
});

describe("exchange-rate fetching", () => {
	it("is off by default, can be turned on, and reads an unknown provider as off", async () => {
		expect(await enabledRateProvider(deps())).toBeNull();
		await expect(exchangeRateStatus(deps())).resolves.toEqual({
			enabled: false,
			host: "rates.example.test",
			lastUpdatedAt: null,
			lastError: null,
			updating: false,
		});
		await expect(updateExchangeRates(deps())).rejects.toMatchObject({
			code: "EXCHANGE_RATES_DISABLED",
		});
		expect(await startDailyExchangeRates(deps())).toBeNull();

		await temp.db
			.insert(settings)
			.values({ key: "exchange_rate_provider", value: "unknown", updatedAt: NOW });
		expect(await enabledRateProvider(deps())).toBeNull();

		await expect(setExchangeRatesEnabled(deps(), true)).resolves.toMatchObject({
			enabled: true,
		});
		expect((await enabledRateProvider(deps()))?.id).toBe("frankfurter");
		await expect(setExchangeRatesEnabled(deps(), false)).resolves.toMatchObject({
			enabled: false,
		});
	});

	it("answers without calling the provider when no foreign account needs a rate", async () => {
		const requests = mockRates();
		await setExchangeRatesEnabled(deps(), true);

		const status = await updateExchangeRates(deps());

		expect(status).toMatchObject({ lastUpdatedAt: NOW, lastError: null });
		expect(requests).toEqual([]);
	});

	it("fetches from the oldest entry to today, stores the inverse rate, then does nothing more that day", async () => {
		const requests = mockRates();
		const usd = await openForeign();
		expect(usd.currency).toBe("USD");
		await setExchangeRatesEnabled(deps(), true);

		const status = await updateExchangeRates(deps());

		expect(status).toMatchObject({ enabled: true, lastUpdatedAt: NOW, lastError: null });
		expect(requests).toEqual(["/v1/2026-09-01..2026-09-21"]);
		const rows = await temp.db
			.select()
			.from(exchangeRates)
			.where(eq(exchangeRates.currency, "USD"))
			.orderBy(exchangeRates.date);
		expect(rows.map((row) => [row.date, row.rate, row.source])).toEqual([
			["2026-09-18", 800_000_000, "provider"],
			["2026-09-21", 800_000_000, "provider"],
		]);

		// Already at today: no second request.
		await updateExchangeRates(deps());
		expect(requests).toHaveLength(1);
	});

	it("keeps a manual rate over the provider's and records a provider failure", async () => {
		mockRates();
		const usd = await openForeign();
		await seedRate("USD", "2026-09-21", 900_000_000);
		await setExchangeRatesEnabled(deps(), true);

		await updateExchangeRates(deps());
		const manual = await temp.db
			.select({ rate: exchangeRates.rate, source: exchangeRates.source })
			.from(exchangeRates)
			.where(eq(exchangeRates.currency, "USD"))
			.orderBy(exchangeRates.date);
		expect(manual[0]).toEqual({ rate: 900_000_000, source: "manual" });
		expect(usd.currency).toBe("USD");

		await temp.db.delete(exchangeRates).where(eq(exchangeRates.date, "2026-09-18"));
		mockRates(() => new HttpResponse(null, { status: 503 }));
		vi.setSystemTime(NOW + 86_400_000);
		const failed = await updateExchangeRates(deps());

		expect(failed).toMatchObject({
			lastUpdatedAt: NOW,
			lastError: "EXCHANGE_RATE_PROVIDER_ERROR",
		});
	});

	it("runs the day's fetch once, refuses a concurrent run, and skips while held", async () => {
		mockRates();
		await openForeign();
		await setExchangeRatesEnabled(deps(), true);

		const daily = await startDailyExchangeRates(deps());
		expect(daily).not.toBeNull();
		// The lease is held before the run finishes.
		await expect(updateExchangeRates(deps())).rejects.toMatchObject({
			code: "EXCHANGE_RATE_UPDATE_IN_PROGRESS",
		});
		await expect(exchangeRateStatus(deps())).resolves.toMatchObject({ updating: true });
		expect(await startDailyExchangeRates(deps())).toBeNull();

		await daily!.run();

		expect(await startDailyExchangeRates(deps())).toBeNull();
		const rows = await temp.db.select().from(exchangeRates);
		expect(rows.length).toBeGreaterThan(0);
	});

	it("reads a run whose lease is still open as updating and not due again", async () => {
		await openForeign();
		await setExchangeRatesEnabled(deps(), true);
		await temp.db
			.insert(settings)
			.values({ key: "exchange_rates_started_at", value: String(NOW - 60_000), updatedAt: NOW });

		expect(await startDailyExchangeRates(deps())).toBeNull();
		await expect(exchangeRateStatus(deps())).resolves.toMatchObject({ updating: true });
	});

	it("starts a new day's run once the previous one finished", async () => {
		mockRates();
		await openForeign();
		await setExchangeRatesEnabled(deps(), true);
		await temp.db.insert(settings).values([
			{ key: "exchange_rates_started_at", value: String(NOW - 86_400_000), updatedAt: NOW },
			{ key: "exchange_rates_finished_at", value: String(NOW - 86_400_000 + 1000), updatedAt: NOW },
		]);

		expect(await startDailyExchangeRates(deps())).not.toBeNull();
	});
});
