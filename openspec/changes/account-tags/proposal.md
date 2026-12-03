## Why

Accounts can come from different sources, but the account list does not show that provenance. Lightweight account tags let the household mark sources such as Enable Banking, scripts or manual entry, including temporary tags, without maintaining a separate tag catalogue.

## What Changes

- Add tags to accounts and allow editing them in the existing account-update dialog.
- Display each account's tags on `/accounts`, using a stable name-derived colour.
- Keep tags account-owned so removing a tag from its last account leaves no standalone tag record.
- Preserve account tags through Archant's full export and import round trip.
- After each successful Enable Banking account sync, set `source:enable-banking` and refresh that account's UTC `last_sync` tag, even when no transactions changed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `account-management`: accounts can carry editable tags, which appear on the accounts page, do not outlive their account associations, and survive an Archant export/import round trip.

## Impact

- `@archant/data`: account tag persistence and migration.
- `@archant/api`: account update validation and account list/detail response data, Enable Banking sync tags, and Archant export/import round trips.
- `@archant/app`: account edit dialog, account rows, and locale strings.
- Tests and generated database types/migration. No new dependency or standalone tag-management screen.
