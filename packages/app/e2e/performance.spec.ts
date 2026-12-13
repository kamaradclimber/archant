import type { Page } from "@playwright/test";

import { formatShortDate } from "../src/lib/balance-change.ts";
import { daysAgo, euros, expect, test, uniqueName } from "./fixtures.ts";

// An investment account's « Performance »: what was put into it, what it is
// worth, what it earned a year and what the fees took. Every figure is computed
// on each read, from the balances, the transactions and the trades.

const tab = (page: Page) => page.getByRole("tab", { name: "Performance" });

// The accounts column is a tab panel too: name the account page's own.
const panel = (page: Page) => page.getByRole("tabpanel", { name: "Performance" });

test("« Performance » reads what went in, what the account is worth and how the balance was valued", async ({
	page,
	api,
}) => {
	const account = await api.openAccount({
		name: uniqueName("PEA"),
		kind: "pea",
		openingBalance: "0",
		openingDate: daysAgo(400),
	});
	await api.addTransaction(account.id, {
		date: daysAgo(390),
		label: "Versement initial",
		amount: "1 000,00",
	});
	// Two valuations, the last recent enough for the balance to count as valued.
	await api.recordSnapshot(account.id, { date: daysAgo(120), balance: "1 150,00" });
	await api.recordSnapshot(account.id, { date: daysAgo(30), balance: "1 250,00" });

	await page.goto(`/accounts/${account.id}?tab=performance`);

	await expect(tab(page)).toHaveAttribute("aria-selected", "true");
	await test.step("the four amounts and the two rates", async () => {
		await expect(panel(page)).toContainText("Valeur actuelle");
		await expect(panel(page)).toContainText(euros(125_000));
		// Net of the withdrawals, and the arithmetic under it.
		await expect(panel(page)).toContainText("Apports, nets des retraits");
		await expect(panel(page)).toContainText(euros(100_000));
		await expect(panel(page)).toContainText(`${euros(100_000)} versés − ${euros(0)} retirés`);
		await expect(panel(page)).toContainText(euros(25_000));
		// Two yearly rates, both after fees, and no « gain moyen par an ».
		await expect(panel(page)).toContainText("Rendement annuel de votre argent, frais déduits");
		await expect(panel(page)).toContainText("Rendement annuel du portefeuille, frais déduits");
		await expect(panel(page)).not.toContainText("Gain moyen par an");
	});

	await test.step("no fee was recorded, and the tab says so rather than showing zeroes", async () => {
		await expect(panel(page)).toContainText("Aucun frais enregistré sur ce compte.");
	});

	await test.step("the balance was valued late, and the note says from when", async () => {
		await expect(panel(page)).toContainText(`Valorisé depuis le ${formatShortDate(daysAgo(120))}`);
	});

	await test.step("one row per year, the year of the opening included", async () => {
		const table = page.getByRole("table", { name: "Par année" });
		const rows = table.getByRole("row");

		await expect(table.getByRole("columnheader")).toHaveText([
			"Année",
			"Versements",
			"Retraits",
			"Frais",
			"Valeur",
			"+/- value",
		]);
		// One row per year of the account's life, the header above them.
		await expect(rows).toHaveCount(3);
		await expect(rows.nth(1)).toContainText(
			`${new Date(`${daysAgo(400)}T00:00:00Z`).getUTCFullYear()}`,
		);
		await expect(rows.nth(2)).toContainText(
			`${new Date(`${daysAgo(0)}T00:00:00Z`).getUTCFullYear()}`,
		);
	});
});

test("a checking account has no « Performance » tab, its flows being spending", async ({
	page,
	api,
}) => {
	const account = await api.openAccount({
		name: uniqueName("Compte courant"),
		kind: "checking",
	});

	await page.goto(`/accounts/${account.id}`);

	await expect(page.getByRole("tab", { name: "Opérations" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(tab(page)).toHaveCount(0);
});

// A livret and a money-market fund grow by their rate, so the tab reads them
// like an investment: one test per kind, generated outside any test body.
for (const { kind, name } of [
	{ kind: "savings" as const, name: "Livret A" },
	{ kind: "money_market" as const, name: "Fonds monétaire" },
]) {
	test(`a ${name} has one`, async ({ page, api }) => {
		const account = await api.openAccount({
			name: uniqueName(name),
			kind,
			openingBalance: "1 000,00",
			openingDate: daysAgo(200),
		});

		await page.goto(`/accounts/${account.id}?tab=performance`);

		await expect(tab(page)).toHaveAttribute("aria-selected", "true");
		// The opening balance is its capital, so the tab reads a real gain.
		await expect(panel(page)).toContainText("Apports, nets des retraits");
		await expect(panel(page)).toContainText(euros(100_000));
	});
}
