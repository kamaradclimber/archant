## Context

AD-6 kept amounts in integer minor units with an ISO 4217 currency and left accounts in other currencies out of totals. The ledger already computes daily balances per account and stores transactions and recurring occurrences with dates and currencies.

## Goals / Non-Goals

**Goals:** Historical conversion at each balance, entry or due date; deterministic fixed-point rounding; off-by-default provider fetching with manual overrides preserved; the existing `leftOut` API fields remain only for genuinely unconvertible currencies.

**Non-Goals:** Cross-currency transfer matching, transaction-level source amount conversion, a new provider abstraction beyond Frankfurter, or exporting rates in Sure's interchange archive.

## Decisions

- **Store base-per-foreign billionths.** `exchange_rates(base_currency, currency, date, rate, source, updated_at)` stores one major unit of `currency` in `base_currency`; conversion uses BigInt and rounds half to even through `packages/data/exchange-rates.ts`. The provider quotes foreign units per base unit, so ingestion inverts it.
- **Carry quotes backward.** A lookup takes the latest stored date on or before the target and falls back to the earliest row before the first quote. Rows are provider business days plus manual rows; weekends and holidays need no duplicated rows. Exports leave rates out whole and resets keep them like security prices.
- **One rate book per request.** `loadRates` builds a lookup once and services pass it only when counted accounts include a foreign currency, so all-reporting-currency households keep the existing SQL paths and volume timings. Query functions group converted sums by date and currency before converting; balances convert point by point.
- **Opt-in fetching, admin-only.** Frankfurter is off until the owner enables it in « Réglages › Placements », names the host in the disclosure, runs on the first signed-in request of the day or the update button, holds a ten-minute lease in settings, and never overwrites manual rows. The provider receives only currencies and dates from the oldest entry to today.
- **Goal and investment edge cases.** Goal summaries convert goal saved/target at today's rate while keeping each goal's currency for detail; investment holdings compute return per account currency then convert gains and book values at the reporting date; period returns convert boundary holdings and trade flows at their dates.

## Risks / Trade-offs

- [Provider rates are ECB reference rates, not card settlement rates] → They are deterministic daily references and manual rows can override a date.
- [Historical rows absent before the oldest fetched quote use the earliest available rate] → Fetching starts from the oldest entry, and the fallback is documented and deterministic.
- [Converting many foreign entries adds grouping work] → Conversion runs only when a foreign currency is counted, and date-grouped SQL keeps row counts bounded.

## Migration Plan

Migration 0120 creates `exchange_rates`. Existing installations have no rows, so every foreign account remains left out with the same notice until the owner enables fetching or inserts manual rates. Rollback drops the new table and returns to the previous exclusions; no existing column changes.
