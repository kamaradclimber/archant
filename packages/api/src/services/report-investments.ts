import type { DateRange } from "../domain/balances/history.ts";
import type { ServiceDeps } from "./deps.ts";
import type { ReturnData } from "./reports.ts";

import { INVESTMENT_TAX_TREATMENTS, investmentTaxTreatment } from "@archant/data/account-types";
import { formatMicros } from "@archant/data/micros";
import type { MinorUnits } from "@archant/data/money";
import { toMinorUnits } from "@archant/data/money";

import { addDays, today } from "../domain/dates.ts";
import { historicalSaleGain, purchaseAverage } from "../domain/holdings/historical-basis.ts";
import { returnOf } from "../domain/holdings/portfolio.ts";
import { percentOf } from "../domain/holdings/positions.ts";
import { conversionOf } from "./exchange-rates.ts";
import { lastBalanceOnOrBefore } from "./ledger/balances.ts";
import { holdingsValueOn, reportSales } from "./ledger/holdings.ts";
import { investmentFunding, investmentMarketFlows } from "./ledger/queries.ts";
import { readInvestmentFigures, reportedAccounts } from "./reports.ts";

const amount = (value: bigint) => toMinorUnits(Number(value));
const sum = (values: readonly (MinorUnits | null)[]) =>
	amount(values.reduce<bigint>((total, value) => total + BigInt(value ?? 0), 0n));

/** Every report investment amount comes from the same eligible accounts and explicit period. */
export async function getReportInvestments(deps: ServiceDeps, range: DateRange) {
	const [{ summary, accounts, positions }, fundingAccounts] = await Promise.all([
		readInvestmentFigures(deps, range),
		reportedAccounts(deps),
	]);
	const reportCurrency = fundingAccounts.currency;
	const rates = fundingAccounts.rates;
	const accountIds = accounts.map((account) => account.id);
	const accountCurrency = new Map(accounts.map((account) => [account.id, account.currency]));
	const conversion = conversionOf(rates, accounts);
	const fundingConversion = conversionOf(rates, fundingAccounts.counted);
	const before = addDays(range.from, -1);
	const [boundaries, flows, historical, funding] = await Promise.all([
		Promise.all(
			accounts.map(async (account) => {
				const [start, end, balance] = await Promise.all([
					holdingsValueOn(deps.db, account.id, before),
					holdingsValueOn(deps.db, account.id, range.to),
					lastBalanceOnOrBefore(deps.db, account.id, before),
				]);
				return {
					gain:
						rates.convertBigInt(end.amount, account.currency, range.to) -
						rates.convertBigInt(start.amount, account.currency, before),
					capital: rates.convertBigInt(BigInt(balance?.balance ?? 0), account.currency, before),
					hasHoldings: start.hasHoldings || end.hasHoldings,
				};
			}),
		),
		investmentMarketFlows(deps, { ...range, accountIds, conversion }),
		reportSales(deps.db, { ...range, accountIds }),
		investmentFunding(deps, {
			...range,
			accountIds: fundingAccounts.counted.map((account) => account.id),
			conversion: fundingConversion,
		}),
	]);
	const gain = boundaries.reduce((total, row) => total + row.gain, flows);
	const capital = boundaries.reduce((total, row) => total + row.capital, 0n);
	const percent = percentOf(gain, capital < 0n ? -capital : capital);
	const periodReturn: ReturnData | null =
		capital === 0n ||
		(!boundaries.some((boundary) => boundary.hasHoldings) &&
			summary.available &&
			summary.activity.trades === 0)
			? null
			: {
					gain: amount(gain),
					percent:
						percent === null ? (gain < 0n ? "-Infinity" : "Infinity") : formatMicros(percent),
					trend: gain > 0n ? "up" : gain < 0n ? "down" : "flat",
				};
	const byAccount = new Map(accounts.map((account) => [account.id, account]));
	// One prefix walk per account/security. All purchases of the snapshot day
	// count, including those recorded after its sale, as Sure's average does.
	const purchases = new Map<string, typeof historical.purchases>();
	for (const purchase of historical.purchases) {
		const key = `${purchase.accountId}:${purchase.securityId}`;
		const rows = purchases.get(key) ?? [];
		rows.push(purchase);
		purchases.set(key, rows);
	}
	const averages = new Map<
		string,
		{ index: number; average: ReturnType<typeof purchaseAverage> }
	>();
	const locks = new Map(
		historical.locks.map((lock) => [`${lock.accountId}:${lock.securityId}`, lock]),
	);
	const sales = historical.sales.map((sale) => {
		const key = `${sale.accountId}:${sale.security.id}`;
		const prefix = averages.get(key) ?? { index: 0, average: { quantity: 0n, value: 0n } };
		const rows = purchases.get(key) ?? [];
		while (prefix.index < rows.length) {
			const next = rows[prefix.index];
			if (next === undefined || sale.snapshotDate === null || next.date > sale.snapshotDate) {
				break;
			}
			const extra = purchaseAverage([next]);
			prefix.average.quantity += extra.quantity;
			prefix.average.value += extra.value;
			prefix.index += 1;
		}
		averages.set(key, prefix);
		const candidate = locks.get(key);
		const lock =
			candidate !== undefined &&
			sale.snapshotDate !== null &&
			sale.snapshotDate >= candidate.lockedOn &&
			(candidate.endedOn === null || sale.snapshotDate <= candidate.endedOn)
				? candidate
				: undefined;

		const currency = accountCurrency.get(sale.accountId) ?? reportCurrency;
		const nativeGain =
			sale.snapshotDate === null
				? null
				: historicalSaleGain(
						{
							...sale,
							costBasis: lock?.costBasis ?? sale.costBasis,
							costBasisLocked: lock !== undefined,
							purchases: prefix.average,
						},
						currency,
					);

		return {
			id: sale.id,
			accountId: sale.accountId,
			date: sale.date,
			security: sale.security,
			gain: nativeGain === null ? null : rates.convert(nativeGain, currency, sale.date),
		};
	});
	const asOf = today(deps.timeZone);
	const gainsByTaxTreatment = INVESTMENT_TAX_TREATMENTS.flatMap((treatment) => {
		const groupAccountIds = new Set(
			accounts
				.filter((account) => investmentTaxTreatment(account) === treatment)
				.map((account) => account.id),
		);
		const holdings = positions
			.filter((position) => groupAccountIds.has(position.accountId))
			.map((position) => {
				const currency = byAccount.get(position.accountId)?.currency ?? reportCurrency;
				const native = returnOf([position], currency)?.gain ?? null;

				return {
					accountId: position.accountId,
					security: {
						id: position.security.id,
						name: position.security.name,
						ticker: position.security.ticker,
					},
					gain: native === null ? null : rates.convert(native, currency, asOf),
				};
			});
		const sold = sales.filter((sale) => groupAccountIds.has(sale.accountId));
		if (holdings.length === 0 && sold.length === 0) {
			return [];
		}
		const unrealizedGain = sum(holdings.map((holding) => holding.gain));
		const realizedGain = sum(sold.map((sale) => sale.gain));
		return [
			{
				treatment,
				totalGain: sum([unrealizedGain, realizedGain]),
				unrealizedGain,
				realizedGain,
				holdings,
				sales: sold,
			},
		];
	});
	return {
		investments: summary.available
			? {
					...summary,
					periodReturn,
					gainsByTaxTreatment,
					accounts: accounts.map((account) => ({
						id: account.id,
						name: account.name,
						type: account.type,
						subtype: account.subtype,
						balance: account.balance,
					})),
				}
			: summary,
		investmentFlows: {
			available: summary.available && (funding.contributions > 0n || funding.withdrawals > 0n),
			currency: reportCurrency,
			contributions: amount(funding.contributions),
			withdrawals: amount(funding.withdrawals),
			netFlow: amount(funding.contributions - funding.withdrawals),
			leftOut: fundingAccounts.leftOut,
		},
	};
}
