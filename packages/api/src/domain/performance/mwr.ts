import type { IsoDate } from "../dates.ts";
import type { CashFlow } from "./flows.ts";

import type { MinorUnits } from "@archant/data/money";
import { toMinorUnits } from "@archant/data/money";

import { daysBetween } from "../dates.ts";

/**
 * A year of 365.25 days, so a leap year does not move an annualised rate, as
 * Excel's `XIRR` counts it.
 */
export const DAYS_PER_YEAR = 365.25;

// Rates the search brackets: from a near-total loss to tenfold in a year. A
// portfolio whose return falls outside is not one this figure can serve.
const LOWEST = -0.9999;
const HIGHEST = 10;
const HALVINGS = 200;

/**
 * What the household put in, and what the account is worth, read at `rate`:
 * the flows compounded to the end, the fees added back to it. Zero at the
 * rate the money earned.
 */
function futureValue(
	rate: number,
	flows: readonly CashFlow[],
	to: IsoDate,
	value: MinorUnits,
	added: readonly CashFlow[],
): number {
	const growth = (date: IsoDate) => (1 + rate) ** (daysBetween(date, to) / DAYS_PER_YEAR);
	let total: number = value;

	for (const flow of flows) {
		total -= flow.amount * growth(flow.date);
	}

	for (const flow of added) {
		total += flow.amount * growth(flow.date);
	}

	return total;
}

/**
 * The annual rate the household's money earned in the account, as a
 * percentage with two decimals, or `null` when no rate answers — an account
 * nothing was put into, or one whose flows and value no single rate
 * reconciles.
 *
 * This is Sure's money-weighted return, the one that only needs the flows and
 * today's value: the balance between them may be stale, since a rate exists
 * whatever the account was worth in between. `added` is read as money the
 * account kept rather than paid, so the rate it answers is the one the
 * portfolio would have earned without those costs.
 */
export function moneyWeightedReturn(
	flows: readonly CashFlow[],
	to: IsoDate,
	value: MinorUnits,
	added: readonly CashFlow[] = [],
): number | null {
	const put = flows.filter((flow) => flow.date <= to);

	if (put.length === 0) {
		return null;
	}

	const at = (rate: number) => futureValue(rate, put, to, value, added);
	const low = at(LOWEST);
	const high = at(HIGHEST);

	// No sign to close on: the same rate answers nothing, as an account funded
	// by a single contribution and now worth nothing has no positive rate.
	if (Number.isNaN(low) || Number.isNaN(high) || Math.sign(low) === Math.sign(high)) {
		return null;
	}

	let closed = LOWEST;
	let open = HIGHEST;
	let closedValue = low;

	for (let step = 0; step < HALVINGS; step += 1) {
		const middle = (closed + open) / 2;
		const middleValue = at(middle);

		if (Math.sign(middleValue) === Math.sign(closedValue)) {
			closed = middle;
			closedValue = middleValue;
		} else {
			open = middle;
		}
	}

	return percentOfRate((closed + open) / 2);
}

/** A rate as a percentage with two decimals, `0.0671` becoming `6.71`. */
export function percentOfRate(rate: number): number {
	const percent = Math.round(rate * 10_000) / 100;

	// A rate that rounds to nothing is a flat one, never a signed zero.
	return percent === 0 ? 0 : percent;
}

/**
 * What the fees cost, in money: the sum of `fees` each compounded to `to` at
 * `rate`. It is the value the account would hold had it never paid them,
 * above the value it holds.
 */
export function capitalized(fees: readonly CashFlow[], to: IsoDate, rate: number): MinorUnits {
	const growth = (date: IsoDate) => (1 + rate) ** (daysBetween(date, to) / DAYS_PER_YEAR);

	return toMinorUnits(
		Math.round(fees.reduce((total, flow) => total + flow.amount * growth(flow.date), 0)),
	);
}
