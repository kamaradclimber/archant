## Why

Accounts held in dollars or another currency are left out of most totals with a notice, which hides a real share of the household's assets. Archant already stores each amount in its own currency; it needs historical rates and one conversion path.

## What Changes

- Store daily exchange rates per base currency and foreign currency, from the ECB's reference rates through Frankfurter or manual rows, and fetch them daily once the owner turns fetching on in « Réglages › Placements ».
- Convert balances at each day's rate and entries at each transaction or due date's rate across net worth, cash flow, budgets, bills, goals, investments, reports and assistant totals.
- Keep the named exclusion notice only for currencies without any stored rate, never assuming a 1:1 fallback.
- Update exports, resets, documentation and tests; exchange rates stay out of the Sure interchange archive and the financial-data reset keeps them like securities' prices.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `money-and-reporting`: cross-account totals convert accounts in another currency through stored daily rates and exclude only currencies without one.
- `budgets`: available cash, bill reservations and budget medians convert foreign currencies when a rate exists and explain only unconvertible ones.

## Impact

- `@archant/data`: `exchange_rates` table, migration and fixed-point conversion helpers.
- `@archant/api`: Frankfurter provider, rate fetch service and admin routes, conversion in queries and services, updated export/reset allowlists.
- `@archant/app`: exchange-rate fetching section in « Réglages › Placements » and locale strings.
- Tests and documentation; no new dependency.
