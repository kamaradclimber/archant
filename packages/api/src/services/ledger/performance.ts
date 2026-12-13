import type { IsoDate } from "../../domain/dates.ts";
import type { FlowInput } from "../../domain/performance/flows.ts";
import type { ServiceDeps } from "../deps.ts";

import { and, eq, gt, gte, lte, max, min, ne } from "drizzle-orm";

import { toMinorUnits } from "@archant/data/money";
import { categories } from "@archant/data/schema/categories";
import { entries } from "@archant/data/schema/entries";
import { holdings } from "@archant/data/schema/holdings";
import { trades } from "@archant/data/schema/trades";
import { transactions } from "@archant/data/schema/transactions";

import { asInflow, asOutflow, notSplitParent } from "./shared.ts";

/** A transaction of an investment account, on its day, with what classifies it. */
export type PerformanceMovement = FlowInput & { date: IsoDate };

/** A cost the account paid to keep its money there, positive. */
export type PerformanceCost = { date: IsoDate; amount: ReturnType<typeof toMinorUnits> };

/**
 * The transactions that move the account's balance, with everything the
 * performance figures need to sort them. No filter on `excluded`: an entry the
 * household leaves out of its reports still moved the balance, and a flow the
 * series cannot see would read as a loss.
 */
export async function performanceMovements(
	deps: ServiceDeps,
	accountId: string,
	from: IsoDate,
	to: IsoDate,
	holdsSecurities: boolean,
): Promise<PerformanceMovement[]> {
	const rows = await deps.db
		.select({
			date: entries.date,
			amount: entries.amount,
			label: transactions.label,
			investmentActivityLabel: transactions.investmentActivityLabel,
			categoryName: categories.name,
			// A transaction sits on one side of a transfer at most, so at most one
			// of these two aliases answers.
			asInflowKind: asInflow.kind,
			asOutflowKind: asOutflow.kind,
		})
		.from(entries)
		.innerJoin(transactions, eq(transactions.entryId, entries.id))
		.leftJoin(categories, eq(categories.id, transactions.categoryId))
		.leftJoin(asInflow, eq(asInflow.inflowTransactionId, entries.id))
		.leftJoin(asOutflow, eq(asOutflow.outflowTransactionId, entries.id))
		.where(
			and(
				eq(entries.accountId, accountId),
				gte(entries.date, from),
				lte(entries.date, to),
				// A pending transaction moves no stored balance (`bookedMovements`),
				// so counting it as a flow would read as a loss it never caused.
				eq(transactions.pending, false),
				// A split parent carries no money of its own: its lines do, and they
				// are transactions too.
				notSplitParent,
			),
		)
		.orderBy(entries.date);

	return rows.map((row) => ({
		date: row.date,
		amount: toMinorUnits(row.amount),
		holdsSecurities,
		investmentActivityLabel: row.investmentActivityLabel,
		transferKind: row.asInflowKind ?? row.asOutflowKind,
		categoryName: row.categoryName,
		label: row.label,
	}));
}

/**
 * The fees the account paid on its orders. A trade's fee is part of its amount,
 * which the balance already carries: it is a cost of the portfolio, never a
 * flow across its border.
 */
export async function performanceTradeFees(
	deps: ServiceDeps,
	accountId: string,
	from: IsoDate,
	to: IsoDate,
): Promise<PerformanceCost[]> {
	const rows = await deps.db
		.select({ date: entries.date, fee: trades.fee })
		.from(trades)
		.innerJoin(entries, eq(entries.id, trades.entryId))
		.where(
			and(
				eq(entries.accountId, accountId),
				gte(entries.date, from),
				lte(entries.date, to),
				gt(trades.fee, toMinorUnits(0)),
			),
		)
		.orderBy(entries.date);

	return rows.map((row) => ({ date: row.date, amount: toMinorUnits(row.fee) }));
}

/**
 * The days the account's balance was revalued, the opening anchor aside: a
 * snapshot or a bank sync restates it, a transaction alone only moves it.
 */
export async function accountValuationDays(
	deps: ServiceDeps,
	accountId: string,
	from: IsoDate,
	to: IsoDate,
): Promise<IsoDate[]> {
	const rows = await deps.db
		.select({ date: entries.date })
		.from(entries)
		.where(
			and(
				eq(entries.accountId, accountId),
				eq(entries.kind, "valuation"),
				ne(entries.valuationKind, "opening_anchor"),
				gte(entries.date, from),
				lte(entries.date, to),
			),
		)
		.orderBy(entries.date);

	return rows.map((row) => row.date);
}

/**
 * The span the account held a priced security: the ledger writes a holding for
 * every day between its first trade and its last balance day, so this is what
 * the account revalues by itself, with no valuation row needed.
 */
export async function accountHoldingsSpan(
	deps: ServiceDeps,
	accountId: string,
): Promise<{ from: IsoDate; to: IsoDate } | null> {
	const row = await deps.db
		.select({ from: min(holdings.date), to: max(holdings.date) })
		.from(holdings)
		.where(eq(holdings.accountId, accountId))
		.get();

	return row === undefined || row.from === null || row.to === null
		? null
		: { from: row.from, to: row.to };
}
