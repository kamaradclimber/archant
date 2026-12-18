import type { TempDatabase } from "../testing/temp-database.ts";
import type { NewAccountInput } from "./ledger/accounts.ts";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toRate } from "@archant/data/exchange-rates";
import { toMinorUnits } from "@archant/data/money";
import { categories } from "@archant/data/schema/categories";
import { exchangeRates } from "@archant/data/schema/exchange-rates";
import { securities } from "@archant/data/schema/securities";

import { quantity as qty, tradePrice } from "../testing/decimals.ts";
import { createTempDatabase } from "../testing/temp-database.ts";
import { listAccounts } from "./accounts.ts";
import { getBudgetCash } from "./budget-cash.ts";
import { getBudget } from "./budgets.ts";
import { getGoalsOverview, getGoalsSummary, createGoal } from "./goals.ts";
import { listHoldings } from "./holdings.ts";
import { createAccount } from "./ledger/accounts.ts";
import { ingest } from "./ledger/ingest.ts";
import { recordTrade } from "./ledger/trades.ts";
import { allBills } from "./recurring/all-bills.ts";
import { billsOverview } from "./recurring/bill-overview.ts";
import { declareBill, editBill } from "./recurring/bills.ts";
import { budgetBillReservations } from "./recurring/budget-reservations.ts";
import { getReportInvestments } from "./report-investments.ts";
import { getReportsPage } from "./reports-page.ts";
import {
	getDashboardCashFlow,
	getInvestmentSummary,
	getNetWorth,
	getSpendingTrend,
} from "./reports.ts";
import { transactionTotals } from "./transactions.ts";

let temp: TempDatabase;
const deps = () => ({ db: temp.db, timeZone: "Europe/Paris" });

beforeEach(async () => {
	temp = await createTempDatabase();
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-09-21T10:00:00Z"));
	await temp.db.insert(exchangeRates).values([
		{
			baseCurrency: "EUR",
			currency: "USD",
			date: "2026-09-01",
			rate: toRate(500_000_000),
			source: "manual",
			updatedAt: 0,
		},
		{
			baseCurrency: "EUR",
			currency: "USD",
			date: "2026-09-20",
			rate: toRate(400_000_000),
			source: "manual",
			updatedAt: 0,
		},
	]);
});

afterEach(async () => {
	vi.useRealTimers();
	await temp.dispose();
});

async function account(overrides: Partial<NewAccountInput> = {}) {
	return createAccount(
		deps(),
		{
			name: "Courant",
			type: "depository",
			subtype: "checking",
			currency: "EUR",
			openingBalance: toMinorUnits(100_000),
			openingDate: "2026-09-01",
			...overrides,
		},
		{ origin: "user" },
	);
}

async function spend(accountId: string, date: string, amount: number, currency = "EUR") {
	const { created } = await ingest(
		deps(),
		accountId,
		{
			transactions: [
				{
					externalId: null,
					date,
					amount: toMinorUnits(amount),
					currency,
					label: "CB",
					reference: null,
					notes: null,
					pending: false,
				},
			],
			balance: null,
			rejected: [],
		},
		{ manual: true },
		{ origin: "user" },
	);

	return created[0] ?? "";
}

describe("currency conversion across widgets", () => {
	it("counts the USD account in net worth, cash flow, accounts, budgets and reports at each date's rate", async () => {
		const eur = await account();
		const usd = await account({
			name: "Dollars",
			currency: "USD",
			openingBalance: toMinorUnits(200_000),
		});
		await spend(eur.id, "2026-09-10", -10_000);
		await spend(usd.id, "2026-09-10", -10_000, "USD");

		const netWorth = await getNetWorth(deps(), { period: "last_30_days" });
		expect(netWorth).toMatchObject({
			currency: "EUR",
			assets: 166_000,
			liabilities: 0,
			netWorth: 166_000,
			leftOut: [],
		});
		expect(netWorth.points).toContainEqual({ date: "2026-09-10", balance: 185_000 });

		const cashFlow = await getDashboardCashFlow(deps(), { period: "last_30_days" });
		expect(cashFlow).toMatchObject({ currency: "EUR", expenses: -15_000, leftOut: [] });

		const accounts = await listAccounts(deps());
		expect(accounts.groups.find((group) => group.classification === "asset")).toMatchObject({
			total: 166_000,
			excludedCount: 0,
		});

		const budget = await getBudget(deps(), "2026-09");
		expect(budget).toMatchObject({ currency: "EUR", leftOut: [] });
		expect(budget.actual).toMatchObject({ spending: 15_000, income: 0 });

		await expect(getBudgetCash(deps())).resolves.toEqual({
			currency: "EUR",
			available: 166_000,
			earmarked: 0,
			free: 166_000,
		});

		await expect(transactionTotals(deps(), {})).resolves.toMatchObject({
			total: 2,
			sum: { amount: -15_000, income: 0, expense: -15_000, currency: "EUR", skippedCount: 0 },
		});

		const report = await getReportsPage(deps(), {
			periodType: "monthly",
			startDate: undefined,
			endDate: undefined,
		});
		expect(report).toMatchObject({ currency: "EUR", summary: { expenses: 15_000 } });
		expect(report.netWorth).toMatchObject({ assets: 166_000, netWorth: 166_000 });
		expect(report.netWorth.groups.asset).toContainEqual({ type: "depository", total: 166_000 });

		const trend = await getSpendingTrend(deps(), "2026-09");
		expect(trend.currentTotal).toBe(-15_000);
	});

	it("converts investment balances, holdings, contributions and period returns", async () => {
		const usd = await account({
			name: "PEA USD",
			type: "investment",
			subtype: "pea",
			currency: "USD",
			openingBalance: toMinorUnits(100_000),
			openingDate: "2026-08-01",
		});
		const security = crypto.randomUUID();
		await temp.db.insert(securities).values({
			id: security,
			name: "Titre USD",
			currency: "USD",
			createdAt: 0,
			updatedAt: 0,
		});
		await recordTrade(
			deps(),
			usd.id,
			{
				side: "buy",
				security: { source: "known", id: security },
				date: "2026-09-10",
				quantity: qty("10"),
				price: tradePrice("100"),
				fee: toMinorUnits(0),
			},
			{ origin: "user" },
		);

		const summary = await getInvestmentSummary(deps(), { period: "last_30_days" });
		expect(summary).toMatchObject({
			available: true,
			currency: "EUR",
			value: 40_000,
			leftOut: [],
			holdings: [{ amount: 40_000 }],
			activity: { contributions: 50_000, trades: 1 },
		});

		const held = await listHoldings(deps(), {});
		expect(held).toMatchObject({ currency: "EUR", totalValue: 40_000 });
		expect(held.holdings[0]?.account.currency).toBe("USD");

		const investments = await getReportInvestments(deps(), {
			from: "2026-09-01",
			to: "2026-09-30",
		});
		expect(investments.investments).toMatchObject({
			currency: "EUR",
			value: 40_000,
			periodReturn: { gain: -10_000, percent: "-20", trend: "down" },
			leftOut: [],
		});
		expect(investments.investmentFlows).toMatchObject({
			currency: "EUR",
			leftOut: [],
		});
	});

	it("converts bill totals, reservations and subscription rollups", async () => {
		const usd = await account({
			name: "Factures USD",
			currency: "USD",
			openingBalance: toMinorUnits(0),
		});
		const categoryId = crypto.randomUUID();
		await temp.db.insert(categories).values({
			id: categoryId,
			name: "Abonnements",
			color: "#e99537",
			icon: "tag",
			parentId: null,
			createdAt: 0,
			updatedAt: 0,
		});
		const declared = await declareBill(deps(), {
			kind: "bill",
			name: "Abonnement USD",
			amount: "100,00",
			accountId: usd.id,
			firstDueOn: "2026-09-25",
			frequency: { preset: "monthly" },
			categoryId,
		});
		await editBill(deps(), declared.id, { billType: "subscription" });

		const overview = await billsOverview(deps());
		expect(overview).toMatchObject({
			currency: "EUR",
			leftOut: [],
			totals: { remaining: 4_000, dueSoon: 4_000, overdue: 0, paid: 0 },
		});

		const rollup = await allBills(deps(), { sort: "due", type: "subscription" });
		expect(rollup.subscriptions).toMatchObject({
			currency: "EUR",
			monthly: 4_000,
			annual: 48_000,
			leftOut: [],
		});

		const reservations = await budgetBillReservations(deps(), {
			from: "2026-09-01",
			to: "2026-09-30",
			currency: "EUR",
		});
		expect(reservations[categoryId]).toEqual({ amount: 4_000, unconvertibleCount: 0 });
	});

	it("converts goals in another currency into the household summary and overview", async () => {
		const usd = await account({
			name: "Épargne USD",
			currency: "USD",
			openingBalance: toMinorUnits(200_000),
		});
		const goal = await createGoal(deps(), {
			name: "Voyage USD",
			kind: "one_off",
			targetMode: "fixed",
			targetAmount: "2 000",
			targetDate: null,
			color: "#27a644",
			icon: "piggy-bank",
			notes: null,
			accounts: [{ accountId: usd.id, allocatedAmount: "" }],
		});

		const summary = await getGoalsSummary(deps());
		expect(summary).toMatchObject({ currency: "EUR", saved: 80_000, target: 80_000, leftOut: [] });
		expect(summary.goals[0]).toMatchObject({
			id: goal.id,
			currency: "EUR",
			saved: 80_000,
			targetAmount: 80_000,
		});

		const overview = await getGoalsOverview(deps());
		expect(overview.indicators).toMatchObject({
			currency: "EUR",
			contributionLeftOut: [],
			monthlyLeftOut: [],
		});
	});
});
