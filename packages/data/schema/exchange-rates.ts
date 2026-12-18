import type { Rate } from "../exchange-rates.ts";

import { sql } from "drizzle-orm";
import { check, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { inList } from "./check.ts";

/** Where a stored rate came from: the provider's fetch, or the owner typing it. */
export const EXCHANGE_RATE_SOURCES = ["provider", "manual"] as const;

export type ExchangeRateSource = (typeof EXCHANGE_RATE_SOURCES)[number];

/**
 * One day's exchange rate as the household's reporting currency sees it:
 * `rate` is how many major units of `baseCurrency` one major unit of
 * `currency` is worth, in billionths (AD-6). A currency has a row per day
 * for which a provider quoted it; lookups carry the latest earlier quote
 * forward, so weekends and holidays need no row.
 */
export const exchangeRates = sqliteTable(
	"exchange_rates",
	{
		baseCurrency: text("base_currency").notNull(),
		currency: text("currency").notNull(),
		/** `YYYY-MM-DD`. */
		date: text("date").notNull(),
		rate: integer("rate").$type<Rate>().notNull(),
		source: text("source").$type<ExchangeRateSource>().notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.baseCurrency, table.currency, table.date] }),
		check("exchange_rates_rate_check", sql`${table.rate} > 0`),
		check("exchange_rates_currency_check", sql`${table.currency} <> ${table.baseCurrency}`),
		check("exchange_rates_source_check", sql`${table.source} in ${inList(EXCHANGE_RATE_SOURCES)}`),
	],
);
