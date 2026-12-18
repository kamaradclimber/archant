## 1. Data and conversion

- [x] 1.1 Add the `exchange_rates` table, fixed-point parse/format/invert/convert helpers and migration 0120; test rounding across different currency decimal places.
- [x] 1.2 Add the Frankfurter provider adapter and service with opt-in setting, daily run lease, manual-row protection, admin routes and daily middleware; test disabled/held/success/failure paths.
- [x] 1.3 Convert reported accounts, cash-flow and activity queries, trades and funding, balances, accounts, transactions totals, budgets, bills, goals, holdings and investment reports; test date-specific conversion and currency-without-rate exclusion.

## 2. Interface and documentation

- [x] 2.1 Add the exchange-rate fetching section to « Réglages › Placements » with disclosure, switch, last update and button; add English and French strings and error codes.
- [x] 2.2 Update `docs/architecture.md`, `docs/sure-parity.md`, `docs/security-model.md`, `docs/deployment.md`, `.env.example` and OpenSpec specs for stored rate conversion.
- [x] 2.3 Keep `exchange_rates` out of the Sure archive and among the tables a financial reset keeps; update export/reset/role tests.

## 3. Verification

- [ ] 3.1 Run data, API, app and targeted end-to-end tests, typecheck, formatting, lint and OpenSpec validation; build and publish the fork image once the working tree is valid.
