import type { MinorUnits } from "./money.ts";

import { divideHalfEven } from "./micros.ts";
import { isCurrencyCode, minorUnitsOf, toMinorUnits } from "./money.ts";

declare const rateBrand: unique symbol;

/**
 * An exchange rate in billionths: one major unit of the quoted currency in
 * the base currency, or the other way round for provider quotes before they
 * are inverted. Nine decimals keep every currency pair precise enough for
 * minor units while staying a safe integer.
 */
export type Rate = number & { readonly [rateBrand]: unique symbol };

const RATE_DECIMALS = 9;

/** One whole rate unit: 1.000000000. */
export const RATE_UNIT = 10n ** BigInt(RATE_DECIMALS);

export function isRate(value: number): value is Rate {
	return Number.isSafeInteger(value) && value > 0;
}

export function toRate(value: number): Rate {
	if (!isRate(value)) {
		throw new RangeError("Exchange rates must be positive safe integers.");
	}

	return value;
}

const DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d+))?$/u;

/**
 * Reads a plain decimal such as `"0.923456"` into billionths, rounding half
 * to even past nine decimals. `null` for anything else and for zero or less.
 */
export function parseRate(text: string): Rate | null {
	const match = DECIMAL_PATTERN.exec(text.trim());

	if (match === null) {
		return null;
	}

	const [, sign, integerPart = "", fraction = ""] = match;
	const digits = BigInt(`${integerPart}${fraction}`);
	const magnitude =
		fraction.length > RATE_DECIMALS
			? divideHalfEven(digits, 10n ** BigInt(fraction.length - RATE_DECIMALS))
			: digits * 10n ** BigInt(RATE_DECIMALS - fraction.length);

	if (sign !== undefined && magnitude !== 0n) {
		return null;
	}

	if (magnitude <= 0n || magnitude > BigInt(Number.MAX_SAFE_INTEGER)) {
		return null;
	}

	return toRate(Number(magnitude));
}

/** Millionths-style plain decimal, without trailing zeros: `"0.923456"`. */
export function formatRate(rate: Rate): string {
	const digits = String(rate).padStart(RATE_DECIMALS + 1, "0");
	const fraction = digits.slice(-RATE_DECIMALS).replace(/0+$/u, "");
	const integer = digits.slice(0, -RATE_DECIMALS);

	return fraction === "" ? integer : `${integer}.${fraction}`;
}

/** One over `rate`, both in billionths. */
export function invertRate(rate: Rate): Rate {
	return toRate(Number(divideHalfEven(RATE_UNIT * RATE_UNIT, BigInt(rate))));
}

export function convertAmountBigInt(amount: bigint, from: string, to: string, rate: Rate): bigint {
	if (from === to) {
		return amount;
	}

	if (!isCurrencyCode(from) || !isCurrencyCode(to)) {
		throw new RangeError("Both currencies must be ISO 4217 codes.");
	}

	const numerator = amount * BigInt(rate) * 10n ** BigInt(minorUnitsOf(to));
	const denominator = RATE_UNIT * 10n ** BigInt(minorUnitsOf(from));

	return divideHalfEven(numerator, denominator);
}

/**
 * Converts an amount from one currency to another at `rate`, the value of
 * one major unit of `from` in `to`. Both currencies' minor units are honoured
 * and the result is rounded half to even, as every other money computation.
 */
export function convertAmount(
	amount: MinorUnits,
	from: string,
	to: string,
	rate: Rate,
): MinorUnits {
	if (from === to) {
		return amount;
	}

	return toMinorUnits(Number(convertAmountBigInt(BigInt(amount), from, to, rate)));
}
