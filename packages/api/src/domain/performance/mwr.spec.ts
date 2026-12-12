import { describe, expect, it } from "vitest";

import { toMinorUnits } from "@archant/data/money";

import { capitalized, moneyWeightedReturn, percentOfRate } from "./mwr.ts";

const at = (date: string, amount: number) => ({ date, amount: toMinorUnits(amount) });

describe("moneyWeightedReturn", () => {
	it("answers the rate of a single contribution left to grow for two years", () => {
		// 1 000 € becoming 1 210 € over two years, a leap year included: 10 % a
		// year, within the cent the value is rounded to.
		const rate = moneyWeightedReturn(
			[at("2020-01-01", 100_000)],
			"2022-01-01",
			toMinorUnits(121_000),
		);

		expect(rate).toBeCloseTo(10, 1);
	});

	it("answers a negative rate when the account is worth less than the money put in", () => {
		const rate = moneyWeightedReturn(
			[at("2020-01-01", 100_000)],
			"2021-01-01",
			toMinorUnits(90_000),
		);

		expect(rate).toBeCloseTo(-10, 1);
	});

	it("is the household's own return: a late contribution does not dilute it like a value", () => {
		// Half the money doubled; the other half arrived a day before the end.
		const rate = moneyWeightedReturn(
			[at("2020-01-01", 100_000), at("2020-12-31", 100_000)],
			"2021-01-01",
			toMinorUnits(300_000),
		);

		expect(rate).toBeGreaterThan(90);
	});

	it("answers null when nothing crossed the border, a balance alone measuring no rate", () => {
		expect(moneyWeightedReturn([], "2021-01-01", toMinorUnits(100_000))).toBeNull();
	});

	it("answers null when the flows and the value no single rate reconciles", () => {
		// Everything taken out, a value left over: no positive rate explains it.
		expect(
			moneyWeightedReturn([at("2020-01-01", -100_000)], "2021-01-01", toMinorUnits(50_000)),
		).toBeNull();
	});

	it("reads the fees added back as money kept, raising the rate", () => {
		const flows = [at("2020-01-01", 100_000)];
		const fees = [at("2020-06-01", 5_000)];
		const net = moneyWeightedReturn(flows, "2021-01-01", toMinorUnits(100_000));
		const gross = moneyWeightedReturn(flows, "2021-01-01", toMinorUnits(100_000), fees);

		expect(net).toBe(0);
		expect(gross).not.toBeNull();
		expect(gross!).toBeGreaterThan(5);
		expect(gross!).toBeLessThan(5.5);
	});
});

describe("percentOfRate", () => {
	it("answers percentage points with two decimals", () => {
		expect(percentOfRate(0.0671)).toBe(6.71);
		expect(percentOfRate(-0.0042)).toBe(-0.42);
		expect(percentOfRate(0)).toBe(0);
	});
});

describe("capitalized", () => {
	it("compounds each fee to the end at the rate, to the minor unit", () => {
		// One year at 10 % is 11 000; 2020's leap day adds the two cents.
		expect(capitalized([at("2020-01-01", 10_000)], "2021-01-01", 0.1)).toBe(11_002);
		expect(capitalized([], "2021-01-01", 0.1)).toBe(0);
	});
});
