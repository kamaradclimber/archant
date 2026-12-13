import type { DailyBalance } from "../balances/forward.ts";
import type { IsoDate } from "../dates.ts";
import type { CashFlow } from "./flows.ts";

import type { MinorUnits } from "@archant/data/money";
import { toMinorUnits } from "@archant/data/money";

import { addDays, daysBetween } from "../dates.ts";
import { flowsByDay } from "./flows.ts";
import { DAYS_PER_YEAR, percentOfRate } from "./mwr.ts";

/**
 * How long a valuation speaks for. A daily-priced account moves most days; one
 * whose broker only reports monthly still answers within a quarter. Past that,
 * the balance between two flows is a cumulation of them, not a valuation, and
 * any figure built on it would describe the calendar rather than the market.
 */
const VALUATION_GRACE_DAYS = 90;

/**
 * What states the account's balance beyond its own entries: the days a
 * valuation row fixes (a snapshot, a bank sync's anchor), and the span the
 * account's priced holdings carry, since the balance of a portfolio is
 * `cash + holdings × price` and its prices are restated every day the ledger
 * recomputes it.
 */
export type ValuationHistory = {
	/** Oldest first. */
	stated: readonly IsoDate[];
	/** First and last day the account held a priced security; `null` before it ever traded. */
	held: { from: IsoDate; to: IsoDate } | null;
};

/**
 * The first day the balance is stated by something other than its entries,
 * `null` when nothing ever states it: the account's history is then a
 * cumulation of its flows, and no market move can be read from it.
 */
export function coverageStart(history: ValuationHistory, from: IsoDate): IsoDate | null {
	const stated = history.stated.find((day) => day >= from) ?? null;
	const held = history.held !== null && history.held.to >= from ? history.held.from : null;

	if (stated === null) {
		return held;
	}

	return held === null ? stated : stated < held ? stated : held;
}

/** Whether a valuation landed within `grace` days before `date`, `date` included. */
export function valuedOn(
	history: ValuationHistory,
	date: IsoDate,
	grace = VALUATION_GRACE_DAYS,
): boolean {
	const earliest = addDays(date, -grace);
	const stated = history.stated.some((day) => day >= earliest && day <= date);
	const { held } = history;

	if (stated) {
		return true;
	}

	// Prices stop at the last day one was fetched, so a held account stays
	// valued for the grace period past it rather than the day it stops.
	return held !== null && date >= held.from && date <= addDays(held.to, grace);
}

/** How the account's balance was carried over the period. */
export type ValuationCoverage = "throughout" | "since" | "none";

/**
 * Whether the account's balance was stated throughout the period, only from a
 * day on, or never: a broker that reports monthly covers the first, one the
 * household started pricing last month the second, and an account whose balance
 * only ever moved on its transactions the third.
 */
export function valuationCoverage(
	history: ValuationHistory,
	from: IsoDate,
	to: IsoDate,
	grace = VALUATION_GRACE_DAYS,
): ValuationCoverage {
	const start = coverageStart(history, from);

	if (start === null || !valuedOn(history, to, grace)) {
		return "none";
	}

	return start <= addDays(from, grace) ? "throughout" : "since";
}

/** A day the balance moved without a movement behind it. */
export type Anomaly = { date: IsoDate; change: MinorUnits };

/**
 * The days the value jumped or fell by more than a fifth with nothing to
 * explain it: a valuation reset, a missing withdrawal, a sync that rewrote the
 * balance. They are reported rather than smoothed, since every figure below
 * reads through them — a broker's reset from 3 224 to 0 is the difference
 * between a gain and a loss.
 */
const ANOMALY_SHARE = 0.2;

/**
 * The days a valuation stated the balance with more than a fifth's change
 * beyond what the day's transactions did: a statement that disagrees with the
 * movements — BoursoBank's chart ignoring a month's redemption, a sync writing
 * a reset — or a gap between two statements long enough for the market to move
 * more than the figure can carry.
 *
 * Two things are left out on purpose. A day with no valuation states nothing:
 * its balance moved by its entries or by the prices, and a stock moving a fifth
 * in a day is a market event, not a mistake. A trade's own amount is no
 * movement either: it leaves the cash and arrives in the holdings, so the
 * balance does not move and counting it would flag every rebalancing.
 */
export function anomalies(
	points: readonly DailyBalance[],
	movements: readonly CashFlow[],
	valuations: readonly IsoDate[],
): Anomaly[] {
	const byDay = flowsByDay(movements);
	const stated = new Set(valuations);

	return points.flatMap((point, index) => {
		const previous = points[index - 1];

		if (previous === undefined || previous.balance <= 0 || !stated.has(point.date)) {
			return [];
		}

		const change = point.balance - previous.balance - (byDay.get(point.date) ?? 0);

		return Math.abs(change) > previous.balance * ANOMALY_SHARE
			? [{ date: point.date, change: toMinorUnits(change) }]
			: [];
	});
}

/**
 * The annual rate the portfolio itself earned, as a percentage with two
 * decimals, or `null` when the series cannot carry one: a balance that was
 * never positive, a day the balance fell through zero (an unrecorded
 * withdrawal or a valuation reset), or a single day of history.
 *
 * Sure's time-weighted return, the one that ignores when money arrived, so it
 * measures the investments rather than the household's timing. It reads a
 * flow as happening at the end of its day, as the stored balance does.
 */
export function timeWeightedReturn(
	points: readonly DailyBalance[],
	external: readonly CashFlow[],
): number | null {
	const last = points.at(-1);

	if (last === undefined) {
		return null;
	}

	const byDay = flowsByDay(external);
	// The chain starts at the first day the account held something: a balance of
	// zero measures no return, and the days before it would stretch the span.
	let index = points.findIndex((point) => point.balance > 0);

	if (index < 0) {
		return null;
	}

	const measured = points[index]!.date;
	let growth = 1;

	for (index += 1; index < points.length; index += 1) {
		const previous = points[index - 1]!;
		const point = points[index]!;

		// A balance of zero or below measures no return: the account was empty
		// after a withdrawal, or a reset left it negative.
		if (previous.balance <= 0) {
			continue;
		}

		const factor = (point.balance - (byDay.get(point.date) ?? 0)) / previous.balance;

		if (factor <= 0) {
			return null;
		}

		growth *= factor;
	}

	const measuredDays = daysBetween(measured, last.date);

	return measuredDays <= 0 ? null : percentOfRate(growth ** (DAYS_PER_YEAR / measuredDays) - 1);
}
