# Investment performance — design

Answer three questions on an investment account: how much did it gain, how much per year, and how much of that did fees take.

## Model

- **Value `V(t)`** is the account's daily ledger balance, the same series the balance chart reads. It is the only authority: positions priced from providers disagree with the broker's own valuation (Revolut Actions USD: 6 748 ledger against 9 752 priced, NVIDIA still at its 2025 purchase price), so positions never feed performance.
- **External flow `F(t)`**, money entering (+) or leaving (−) the account, first rule that matches: (1) `investmentActivityLabel` when set — Contribution +, Withdrawal −, every other label internal; (2) a paired transfer — `investment_contribution` +, `internal_move` + when it arrives and − when it leaves, since money coming from another investment is capital this account gained; (3) the category — « Frais bancaires » fee, « Impôts et taxes » tax; (4) for a positive amount the label's words, `dividend|coupon|intérêt` reading income rather than a fresh contribution, and for a negative one `prélèvements fiscaux|impôt` reading a tax rather than a withdrawal; (5) the sign.
- **Fees `Φ(t)`** are the trade `fee` column plus the transactions classified as Fee. They are internal: they lower `V` without being a flow, which is exactly what makes the impact measurable.
- The **opening anchor** counts as the first contribution: it is the capital the account started with, and leaving it out would read the initial balance as a gain.

## Metrics

- Invested capital `I(t) = Σ F`; **total gain** `V(now) − I(now)`, in minor units and in percent.
- **MWR / TRI** by bisection on `Σ −F·d + V(now)·d = 0`: exact whatever the valuation frequency, since it needs no intermediate value. Always shown.
- **TWR** by chaining `(V_t − F_t)/V_{t−1}`, shown only when the balance was valued within a quarter of today and no day fell through zero; the two rates sit side by side, the household's and the portfolio's.
- **Average yearly gain**: the TRI, plus `gain / years` in euros.
- **Fee impact**: gross series `V(t) + Σ Φ` capitalised at the gross rate, gross TRI by fixed point. Reported as fees per year, fees as a share of average capital, points of TRI lost, and euros lost.
- **Valuation coverage**, three cases: `throughout` when something states the balance from the start, `since` when it only starts later, `none` when nothing ever does. A balance is stated by a valuation row — a snapshot, a bank sync's anchor — or by the priced holdings, since the ledger computes `cash + holdings × price` every day.
- **Per-year table** in the same panel: versements, retraits, frais, valeur au dernier jour, gain de l'année. A year whose close was not valued says « non valorisé » rather than showing a false zero, and its gain stays unknown when either end is.
- Rates travel as percentages with two decimals; amounts stay bigint minor units.
- A day the balance moved by more than 20 % beyond what its entries explain is reported as an **anomaly** (Revolut Actions USD fell 3 224 → 0 on 2024-12-01 with no transaction), never smoothed away.

## Computed live, nothing stored

No table, no migration, no cache, no cron: `accountPerformance` reads the balances, the transactions, the trades, the valuations and the holdings on each request, over the account's whole life up to today, and returns the figures. A transaction added, re-categorised, given an activity label or paired as a transfer changes the answer on the next load, and so does a new snapshot or a corrected balance.

In the interface, `queryKeys.accounts.performance(id)` sits under `["accounts", "detail", id", …]` as `balances` does, so every existing write invalidation — transaction, trade, snapshot, price, lock — already refreshes the tab without a line of new invalidation code; the client re-reads after the 30-second stale time.

## Contract and interface

- `GET /api/accounts/:id/performance` → `{ currency, from, to, years, value, investedCapital, averageCapital, gain, gainPercent, mwr, twr, averageYearlyGain, fees: { total, perYear, shareOfCapital, grossMwr, pointsLost, eurosLost, tax }, coverage: { valuation, since, anomalies, contributionCount, withdrawalCount, income }, annual[], points[] }`. Read-only, account-access scope.
- A « Performance » tab, present on investment accounts only, between « Ordres » and « Imports »; the default tab stays « Opérations » for every account type.
- Panels, all on that one tab: six figures (valeur, capital investi, plus-value, gain moyen par an, rendement de votre argent, rendement du portefeuille), the value-against-invested-capital chart, the fee block, the per-year table and the coverage note.
- Files: `packages/api/src/domain/performance/{flows,mwr,twr}.ts` with specs, `services/ledger/performance.ts` for the reads (only `services/ledger/` touches those tables, AD-2), `services/performance.ts`, the route in `routes/accounts.ts` and its spec, `hooks/useAccountPerformance.ts`, the panel in the account route, `components/{PerformanceChart,LazyPerformanceChart}.tsx`, locale keys in both files, `e2e/performance.spec.ts`.
