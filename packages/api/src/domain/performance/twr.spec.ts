import type { DailyBalance } from "../balances/forward.ts";

import { describe, expect, it } from "vitest";

import { toMinorUnits } from "@archant/data/money";

import { anomalies, timeWeightedReturn, valuationCoverage, valuedOn } from "./twr.ts";

const day = (date: string, amount: number): DailyBalance => ({
	date,
	balance: toMinorUnits(amount),
});

const flow = (date: string, amount: number) => ({ date, amount: toMinorUnits(amount) });

/** Only valuation rows state the balance; the account never holds a priced security here. */
const stated = (...days: string[]) => ({ stated: days, held: null });

describe("timeWeightedReturn", () => {
	it("answers the rate of a balance that quadrupled over two years", () => {
		const points = [day("2020-01-01", 100_000), day("2022-01-01", 400_000)];

		expect(timeWeightedReturn(points, [])).toBeCloseTo(99.91, 1);
	});

	it("ignores when money arrived, unlike the money-weighted return", () => {
		// 1 000 € doubling in a year, then 1 000 € added on the last day: the
		// portfolio still earned 100 % on what it held, 41 % a year over the two.
		const points = [
			day("2020-01-01", 100_000),
			day("2021-01-01", 200_000),
			day("2022-01-01", 300_000),
		];

		expect(timeWeightedReturn(points, [flow("2022-01-01", 100_000)])).toBeCloseTo(41.4, 0);
	});

	it("annualises from the first day it measured, not from an empty start", () => {
		const points = [day("2020-01-01", 0), day("2020-06-01", 100_000), day("2021-06-01", 110_000)];

		expect(timeWeightedReturn(points, [flow("2020-06-01", 100_000)])).toBeCloseTo(10, 1);
	});

	it("answers null when the balance fell through zero, a reset breaking the chain", () => {
		const points = [day("2020-01-01", 100_000), day("2020-06-01", -20_000)];

		expect(timeWeightedReturn(points, [])).toBeNull();
	});

	it("answers null for a single day, which spans no year", () => {
		expect(timeWeightedReturn([day("2020-01-01", 100_000)], [])).toBeNull();
	});
});

describe("valuationCoverage", () => {
	it("answers throughout when the first valuation comes with the account", () => {
		expect(valuationCoverage(stated("2020-01-02", "2020-02-02"), "2020-01-01", "2020-03-01")).toBe(
			"throughout",
		);
	});

	it("answers since when the household only started valuing the account later", () => {
		expect(valuationCoverage(stated("2020-04-15"), "2020-01-01", "2020-05-01")).toBe("since");
		// A first valuation inside the grace period still counts as covering it.
		expect(valuationCoverage(stated("2020-03-01"), "2020-01-01", "2020-04-01")).toBe("throughout");
	});

	it("answers none without a valuation, a balance its entries alone carry", () => {
		expect(valuationCoverage(stated(), "2020-01-01", "2020-04-01")).toBe("none");
		// One from before the period says nothing about it.
		expect(valuationCoverage(stated("2019-12-01"), "2020-01-01", "2020-04-01")).toBe("none");
	});
});

describe("valuedOn", () => {
	it("answers within the grace period, and not past it", () => {
		const history = stated("2020-01-03");

		expect(valuedOn(history, "2020-04-02")).toBe(true);
		expect(valuedOn(history, "2020-04-03")).toBe(false);
	});

	it("counts a valuation of the day itself", () => {
		expect(valuedOn(stated("2020-01-10"), "2020-01-10")).toBe(true);
	});

	it("counts every day a priced holding carries, not just the last price", () => {
		const history = { stated: [], held: { from: "2020-01-01", to: "2020-12-31" } };

		expect(valuedOn(history, "2020-06-30")).toBe(true);
		// Prices stop at the last fetch, and stay good for the grace period after it.
		expect(valuedOn(history, "2021-03-31")).toBe(true);
		expect(valuedOn(history, "2021-04-01")).toBe(false);
		expect(valuedOn(history, "2019-12-31")).toBe(false);
	});
});

describe("anomalies", () => {
	it("reports a stated balance that moved by more than a fifth with no movement behind it", () => {
		const points = [
			day("2020-01-01", 100_000),
			day("2020-01-02", 120_000),
			day("2020-01-03", 0),
			day("2020-01-04", 50_000),
		];

		// A fifth exactly is left alone; only the statement of 3 January jumped.
		expect(
			anomalies(points, [flow("2020-01-04", 50_000)], ["2020-01-02", "2020-01-03", "2020-01-04"]),
		).toEqual([{ date: "2020-01-03", change: toMinorUnits(-120_000) }]);
	});

	it("keeps a day an entry explains out, however large", () => {
		const points = [day("2020-01-01", 100_000), day("2020-01-02", 1_000_000)];

		expect(anomalies(points, [flow("2020-01-02", 900_000)], ["2020-01-02"])).toEqual([]);
	});

	it("says nothing of a day no valuation stated, where only prices moved", () => {
		const points = [day("2020-01-01", 100_000), day("2020-01-02", 400_000)];

		expect(anomalies(points, [], [])).toEqual([]);
	});
});
