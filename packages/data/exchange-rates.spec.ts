import { describe, expect, it } from "vitest";

import { convertAmount, formatRate, invertRate, parseRate, toRate } from "./exchange-rates.ts";
import { toMinorUnits } from "./money.ts";

describe("exchange rates", () => {
	it("parses and formats decimal rates in billionths", () => {
		expect(parseRate("1")).toBe(1_000_000_000);
		expect(parseRate("0.923456")).toBe(923_456_000);
		expect(parseRate("0.0000000004")).toBeNull();
		expect(parseRate("0.000000001")).toBe(1);
		expect(parseRate("0.0000000015")).toBe(2);
		expect(parseRate("2.5")).toBe(2_500_000_000);
		expect(parseRate("-1")).toBeNull();
		expect(parseRate("0")).toBeNull();
		expect(parseRate("abc")).toBeNull();
		expect(parseRate("1,5")).toBeNull();
		expect(parseRate("99999999999999999")).toBeNull();
		expect(formatRate(toRate(923_456_000))).toBe("0.923456");
		expect(formatRate(toRate(1_000_000_000))).toBe("1");
	});

	it("refuses rates that are not positive safe integers", () => {
		expect(() => toRate(0)).toThrow(RangeError);
		expect(() => toRate(-1)).toThrow(RangeError);
		expect(() => toRate(1.5)).toThrow(RangeError);
	});

	it("inverts a rate", () => {
		expect(invertRate(parseRate("1.25")!)).toBe(800_000_000);
	});

	it("converts amounts honouring both currencies' minor units and rounding half to even", () => {
		expect(convertAmount(toMinorUnits(10_000), "USD", "EUR", parseRate("0.92")!)).toBe(9_200);
		expect(convertAmount(toMinorUnits(1_000), "JPY", "EUR", parseRate("0.0062")!)).toBe(620);
		expect(convertAmount(toMinorUnits(10), "EUR", "EUR", parseRate("2")!)).toBe(10);
		expect(convertAmount(toMinorUnits(1), "USD", "EUR", parseRate("0.925")!)).toBe(1);
		expect(() => convertAmount(toMinorUnits(1), "XXX", "EUR", toRate(1_000_000_000))).toThrow(
			RangeError,
		);
	});
});
