import type { IsoDate } from "../dates.ts";

import type { ActivityLabel } from "@archant/data/activity-labels";
import type { MinorUnits } from "@archant/data/money";
import { toMinorUnits } from "@archant/data/money";
import type { TransferKind } from "@archant/data/transfer-kinds";

/**
 * What one movement of an investment account did to the household's money.
 * `contribution` and `withdrawal` cross the envelope's border; the four others
 * happen inside it, so they change the value without being a flow: a fee, a
 * tax and an income leave the portfolio's own performance to carry them, and
 * `internal` is a trade, an arbitrage or a move between two investments.
 */
export type PerformanceFlow = "contribution" | "withdrawal" | "fee" | "tax" | "income" | "internal";

/** A dated amount in minor units, positive as the household receives it. */
export type CashFlow = { date: IsoDate; amount: MinorUnits };

export type FlowInput = {
	amount: MinorUnits;
	/**
	 * Whether the account holds securities (AD-22). It decides what an
	 * unexplained outflow is: a purchase, whose cash becomes a holding, on an
	 * investment account; money leaving the account on a livret, which has
	 * nothing to buy.
	 */
	holdsSecurities: boolean;
	/** The owner's own label, which wins over every guess below. */
	investmentActivityLabel: ActivityLabel | null;
	/** The kind of the transfer this transaction is one side of, if any. */
	transferKind: TransferKind | null;
	/** The household's category, by name. */
	categoryName: string | null;
	/** The transaction's label, as the broker or the import wrote it. */
	label: string;
};

/**
 * Sure's `ActivityLabel` read as a performance flow. Only « Contribution » and
 * « Withdrawal » cross the border: a buy, a sale, an arbitrage, a reinvestment
 * or a sweep moves money inside the account, and a dividend or an interest is
 * earned by the portfolio, not brought in.
 */
const LABEL_FLOWS = {
	Buy: "internal",
	Sell: "internal",
	"Sweep In": "internal",
	"Sweep Out": "internal",
	Dividend: "income",
	Reinvestment: "internal",
	Interest: "income",
	Fee: "fee",
	Transfer: "internal",
	Contribution: "contribution",
	Withdrawal: "withdrawal",
	Exchange: "internal",
	Other: "internal",
} as const satisfies Record<ActivityLabel, PerformanceFlow>;

/**
 * The default categories that name a cost, in both languages Archant seeds
 * them in (`default-categories.ts`). Sure finds its contributions category by
 * name too; an owner who renames one of these moves the cost back into the
 * flows, which the « Performance » tab then shows as a withdrawal, and sets
 * the transaction's activity label to put it right.
 */
const FEE_CATEGORIES: ReadonlySet<string> = new Set(["Frais bancaires", "Fees"]);
const TAX_CATEGORIES: ReadonlySet<string> = new Set(["Impôts et taxes", "Taxes"]);

/**
 * The words a bank, a broker or an import puts in a label for money the account
 * earned, or for a levy it paid on the way out. No field carries either: the
 * activity label would, and is null until the owner or a rule sets it, so an
 * amount that arrives without one is read here rather than counted as a
 * contribution — which would inflate the invested capital by the dividend — or
 * as a withdrawal, which would make the household look as if it had received
 * the tax.
 *
 * A livret's interest says « *INTER.BRUTS » or « INTERETS CREDITEURS » and a
 * money-market fund's « Rendement »; `\binter` keeps « virement interne » out,
 * whose money crosses the account's border like any other transfer.
 */
const INCOME_LABEL =
	/dividend|coupon|interest|distribution|dividende|intérêt|\binter(?:\.|ets)|rendement/iu;
const TAX_LABEL = /prélèvements? (?:fiscaux|sociaux)|impôt|taxe/iu;

/**
 * A redemption leaving the envelope. `\b` keeps « rachat » out of the
 * purchase words below, where it would otherwise read as `r-achat`.
 */
const REDEMPTION_LABEL = /\brachat|\bretrait|withdrawal/iu;

/**
 * A trade or a subscription inside the portfolio: an « ACHAT COMPTANT » buys a
 * security with the account's cash, a « souscription » subscribes to a project
 * the account lends to, and a « vente » brings the cash back. Money changes
 * pocket, not envelope. Brokers and the imports record these as plain
 * transactions, with no transfer to pair and often no security, so the words
 * are the only thing that tells them from a redemption.
 */
const TRADE_LABEL = /\bachat|\bvente|cession|\bbuy\b|\bsell\b|souscription/iu;

/**
 * What one transaction of an investment account is, the first rule that
 * answers winning: the owner's label, then the transfer Archant paired, then
 * the category, then the label's words and, last, the sign.
 */
export function flowOf(input: FlowInput): PerformanceFlow {
	const { amount, investmentActivityLabel: label, transferKind, categoryName } = input;

	if (label !== null) {
		return LABEL_FLOWS[label];
	}

	if (transferKind === "investment_contribution") {
		return "contribution";
	}

	// Money entering an investment account from a depository is always an
	// `investment_contribution` (`transferKindOf`), so an `internal_move` here
	// left another investment, a property or a vehicle: coming in, it is
	// capital this account gained; going out, it left the envelope.
	if (transferKind === "internal_move") {
		return amount > 0 ? "contribution" : "withdrawal";
	}

	if (categoryName !== null) {
		if (FEE_CATEGORIES.has(categoryName)) {
			return "fee";
		}

		if (TAX_CATEGORIES.has(categoryName)) {
			return "tax";
		}
	}

	if (REDEMPTION_LABEL.test(input.label)) {
		return "withdrawal";
	}

	if (TRADE_LABEL.test(input.label)) {
		return "internal";
	}

	if (amount > 0) {
		return INCOME_LABEL.test(input.label) ? "income" : "contribution";
	}

	if (TAX_LABEL.test(input.label)) {
		return "tax";
	}

	// Last: an outflow with nothing to explain it. On an investment account it
	// stays in the portfolio — reading a purchase as a withdrawal would invent a
	// gain of its size, as the seven « ACHAT COMPTANT » lines of a PEA turned
	// 94 377 € of purchases into a 93 821 € gain. A livret has nothing to buy,
	// so there the money left the account.
	return input.holdsSecurities ? "internal" : "withdrawal";
}

export type Envelope = {
	/** What crossed the border, signed, oldest first: the money the household put in and took out. */
	external: CashFlow[];
	/** What the account paid to keep the money there, positive, oldest first. */
	fees: CashFlow[];
	contributions: MinorUnits;
	/** A positive magnitude, as a cost. */
	withdrawals: MinorUnits;
	feesPaid: MinorUnits;
	tax: MinorUnits;
	income: MinorUnits;
	contributionCount: number;
	withdrawalCount: number;
};

/**
 * One investment account's movements, sorted into what crossed its border and
 * what happened inside it. The opening anchor arrives as a contribution: it is
 * the capital the account started with, so leaving it out would count the
 * initial balance as a gain.
 */
export function envelopeOf(movements: readonly (FlowInput & { date: IsoDate })[]): Envelope {
	const envelope: Envelope = {
		external: [],
		fees: [],
		contributions: toMinorUnits(0),
		withdrawals: toMinorUnits(0),
		feesPaid: toMinorUnits(0),
		tax: toMinorUnits(0),
		income: toMinorUnits(0),
		contributionCount: 0,
		withdrawalCount: 0,
	};

	for (const movement of movements) {
		const flow = flowOf(movement);
		const { amount, date } = movement;

		if (flow === "contribution" || flow === "withdrawal") {
			envelope.external.push({ date, amount });
		}

		switch (flow) {
			case "contribution": {
				envelope.contributions = toMinorUnits(envelope.contributions + amount);
				envelope.contributionCount += 1;
				break;
			}
			case "withdrawal": {
				envelope.withdrawals = toMinorUnits(envelope.withdrawals - amount);
				envelope.withdrawalCount += 1;
				break;
			}
			case "fee": {
				envelope.fees.push({ date, amount: toMinorUnits(amount * -1) });
				envelope.feesPaid = toMinorUnits(envelope.feesPaid - amount);
				break;
			}
			case "tax": {
				envelope.tax = toMinorUnits(envelope.tax - amount);
				break;
			}
			case "income": {
				envelope.income = toMinorUnits(envelope.income + amount);
				break;
			}
			default:
		}
	}

	return envelope;
}

/** The external flows of a list of days, by day, for the returns that read them. */
export function flowsByDay(flows: readonly CashFlow[]): Map<IsoDate, number> {
	const byDay = new Map<IsoDate, number>();

	for (const { date, amount } of flows) {
		byDay.set(date, (byDay.get(date) ?? 0) + amount);
	}

	return byDay;
}
