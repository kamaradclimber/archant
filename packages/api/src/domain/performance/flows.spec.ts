import type { FlowInput } from "./flows.ts";

import { describe, expect, it } from "vitest";

import { toMinorUnits } from "@archant/data/money";

import { envelopeOf, flowOf, flowsByDay } from "./flows.ts";

/** A movement of −100 € unless it says otherwise, with nothing to classify it. */
function movement(overrides: Partial<FlowInput> = {}): FlowInput {
	return {
		amount: toMinorUnits(-10_000),
		holdsSecurities: true,
		investmentActivityLabel: null,
		transferKind: null,
		categoryName: null,
		label: "",
		...overrides,
	};
}

/** The same, on a day. */
function dated(date: string, overrides: Partial<FlowInput> = {}): FlowInput & { date: string } {
	return { ...movement(overrides), date };
}

describe("flowOf", () => {
	it("reads the opening balance's contribution the owner recorded as one", () => {
		expect(
			flowOf(movement({ amount: toMinorUnits(500_000), investmentActivityLabel: "Contribution" })),
		).toBe("contribution");
		expect(flowOf(movement({ investmentActivityLabel: "Withdrawal" }))).toBe("withdrawal");
	});

	it.each([
		["Buy", "internal"],
		["Sell", "internal"],
		["Dividend", "income"],
		["Interest", "income"],
		["Fee", "fee"],
		["Reinvestment", "internal"],
		["Transfer", "internal"],
		["Other", "internal"],
	] as const)("reads the owner's %s as %s, ahead of every guess", (label, expected) => {
		// A category that would say otherwise: the label is the owner's word.
		expect(
			flowOf(
				movement({
					amount: toMinorUnits(4_000),
					investmentActivityLabel: label,
					categoryName: "Frais bancaires",
				}),
			),
		).toBe(expected);
	});

	it("reads a paired contribution as money in, whichever account the import came from", () => {
		expect(
			flowOf(
				movement({ amount: toMinorUnits(70_000_000), transferKind: "investment_contribution" }),
			),
		).toBe("contribution");
	});

	it("reads an internal move as capital in when it arrives and a withdrawal when it leaves", () => {
		// Money from another investment account (an Enerfip arbitrage, say) is
		// capital this account gained: the household's spending view calls it
		// internal, this account's return cannot.
		expect(flowOf(movement({ amount: toMinorUnits(500_000), transferKind: "internal_move" }))).toBe(
			"contribution",
		);
		expect(
			flowOf(movement({ amount: toMinorUnits(-1_059_493), transferKind: "internal_move" })),
		).toBe("withdrawal");
	});

	it("reads a bank fee and a tax from their category, in either seeded language", () => {
		expect(flowOf(movement({ categoryName: "Frais bancaires" }))).toBe("fee");
		expect(flowOf(movement({ categoryName: "Fees" }))).toBe("fee");
		expect(flowOf(movement({ categoryName: "Impôts et taxes" }))).toBe("tax");
		expect(flowOf(movement({ categoryName: "Taxes" }))).toBe("tax");
	});

	it("reads a dividend the label names as income rather than as a fresh contribution", () => {
		expect(
			flowOf(movement({ amount: toMinorUnits(8_318), label: "Distribution de dividendes" })),
		).toBe("income");
		expect(flowOf(movement({ amount: toMinorUnits(2_384), label: "Détachement de coupon" }))).toBe(
			"income",
		);
		expect(flowOf(movement({ amount: toMinorUnits(1_411), label: "Dividend" }))).toBe("income");
	});

	it.each([
		"*INTER.BRUTS 31/12/23",
		"INTERETS CREDITEURS DE L'ANNEE TAUX 3",
		"Interets Crediteurs De L'annee",
		"INTÉRÊTS REÇUS BRUTS 3.6 RETENUE",
		"Rendement (#FR001400ODL1)",
	])("reads the interest a bank or a fund pays as income: %j", (label) => {
		expect(flowOf(movement({ amount: toMinorUnits(433_09), label }))).toBe("income");
	});

	it("keeps a transfer the label calls « interne » a contribution, not interest", () => {
		expect(
			flowOf(
				movement({ amount: toMinorUnits(1_800_000), label: "Virement interne depuis BOURSORAMA" }),
			),
		).toBe("contribution");
	});

	it("reads what is left by its sign: a premium landing is a contribution", () => {
		expect(
			flowOf(movement({ amount: toMinorUnits(30_000), label: "prelevement (#80020988)" })),
		).toBe("contribution");
	});

	it("reads a redemption named as one as a withdrawal, « rachat » never as a purchase", () => {
		expect(flowOf(movement({ amount: toMinorUnits(-1_059_493), label: "Rachat partiel" }))).toBe(
			"withdrawal",
		);
		expect(flowOf(movement({ amount: toMinorUnits(-1_070_519), label: "RACHAT PARTIEL" }))).toBe(
			"withdrawal",
		);
		expect(
			flowOf(movement({ amount: toMinorUnits(-920_000), label: "Retrait vers compte courant" })),
		).toBe("withdrawal");
	});

	it.each([
		["ACHAT COMPTANT 20 juin 2023", -74129],
		["ACHAT COMPTANT ETR 5 déc. 2025", -2999005],
		["Paiement souscription 587030 - Melvan Horizon", -500000],
		["Vente de titres", 123456],
	])("reads %j as money staying in the portfolio", (label, amount) => {
		expect(flowOf(movement({ amount: toMinorUnits(amount), label }))).toBe("internal");
	});

	it("keeps an outflow nothing explains inside the portfolio rather than inventing a gain", () => {
		// The seven purchases of a PEA arrived as plain transactions: read as
		// withdrawals, they offset its contributions and its whole value became a
		// gain of 93 821 €.
		expect(flowOf(movement({ amount: toMinorUnits(-2_004_402), label: "" }))).toBe("internal");
	});

	it("reads the same outflow on a livret as money leaving, which has nothing to buy", () => {
		// A money-market fund's « Transfert sortant » went to a bank account; the
		// app had no counterpart to pair it with.
		const livret = {
			amount: toMinorUnits(-3_000_000),
			label: "Transfert sortant",
			holdsSecurities: false,
		};

		expect(flowOf(movement(livret))).toBe("withdrawal");
		// Its incoming twin is still money arriving.
		expect(flowOf(movement({ ...livret, amount: toMinorUnits(3_000_509) }))).toBe("contribution");
	});

	it("does not read a label that merely mentions a rate as income", () => {
		expect(flowOf(movement({ amount: toMinorUnits(30_000), label: "Versement 3 %" }))).toBe(
			"contribution",
		);
	});
});

describe("envelopeOf", () => {
	const movements = [
		dated("2026-01-10", { amount: toMinorUnits(500_000) }),
		dated("2026-03-31", { investmentActivityLabel: "Fee" }),
		dated("2026-06-12", { amount: toMinorUnits(3_326), label: "Distribution de dividendes" }),
	];

	it("counts contributions and withdrawals across the border, and income inside it", () => {
		const envelope = envelopeOf([
			...movements,
			dated("2026-07-08", {
				amount: toMinorUnits(-1_059_493),
				label: "Rachat partiel",
			}),
		]);

		expect(envelope.contributions).toBe(500_000);
		expect(envelope.withdrawals).toBe(1_059_493);
		expect(envelope.income).toBe(3_326);
		expect(envelope.contributionCount).toBe(1);
		expect(envelope.withdrawalCount).toBe(1);
		expect(envelope.external).toEqual([
			{ date: "2026-01-10", amount: 500_000 },
			{ date: "2026-07-08", amount: -1_059_493 },
		]);
	});

	it("keeps a fee as a positive cost, apart from the flows that cross the border", () => {
		const envelope = envelopeOf(movements);

		expect(envelope.fees).toEqual([{ date: "2026-03-31", amount: 10_000 }]);
		expect(envelope.feesPaid).toBe(10_000);
		expect(envelope.external.some((flow) => flow.amount === -10_000)).toBe(false);
	});

	it("groups a day's flows so the returns read one number per day", () => {
		expect(flowsByDay(envelopeOf(movements).external)).toEqual(new Map([["2026-01-10", 500_000]]));
	});
});
