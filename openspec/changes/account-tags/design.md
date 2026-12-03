## Context

See `proposal.md` for motivation and `specs/account-management/spec.md` for the behavior contract. Accounts already use one `accounts` row as their persistence unit; account edits go through `PATCH /api/accounts/:id`, and `/accounts` is populated from the account list response.

## Goals / Non-Goals

**Goals:** Keep the patch local to account storage, the existing account update path, the accounts page, the Enable Banking sync path, and the existing Archant archive round trip. Preserve tags as ordinary account data with no independent lifecycle.

**Non-Goals:** A shared tag catalogue, tag search/filtering, a tag-management screen, editable colours, or a new dependency.

## Decisions

- **Store a JSON string array on each account.** Add a non-null `tags` JSON-text column defaulting to `[]`. A standalone tag table would require reference cleanup and add CRUD/persistence plumbing for volatile values; account-owned arrays make the last-use cleanup automatic and keep reads simple. Existing rows receive the empty-array default.
- **Reuse account update and read responses.** Accept the tag array as part of the existing account patch, validate it at the API boundary, and include it in account summary/detail data. No separate tag endpoint or catalogue query is needed. The update dialog uses a comma-separated text input, trims values, ignores blanks and removes exact duplicates before sending the array; commas therefore delimit tags rather than belonging to a tag name.
- **Preserve tags in the Archant archive extension.** Write the tag array as `data.archant.tags` on each `Account` line in `all.ndjson`, and read it back when importing. A missing field, as in a Sure export, becomes `[]`; `accounts.csv` stays Sure-compatible and unchanged.
- **Compute colour at render time.** Hash the tag name into a small, fixed palette of readable badge classes. This gives a repeatable colour without a stored colour field, random state, migration churn or a colour editor.
- **Let a successful Enable Banking account sync maintain its labels.** After the account's ledger ingest succeeds, preserve its other tags, ensure one `source:enable-banking` tag, and replace any `last_sync:*` tag with the run's UTC ISO 8601 timestamp. Refresh on successful no-change reads too; a failed account is not relabelled. This keeps provenance and freshness beside the account without introducing provider-specific tag state.

## Risks / Trade-offs

- [Tags cannot contain commas in the dialog input] → Use commas as the compact delimiter and state that in the field hint; the requested source and date tags do not need commas.
- [A palette can assign the same colour to different names] → Colour is decorative only; every badge retains its text label.
- [Malformed legacy JSON could break account reads] → New writes are Zod-validated; migration initializes old rows to `[]`, and tests cover the stored shape.
- [Older or Sure archives have no account tags] → Treat an absent or invalid `archant.tags` value as an empty set, leaving those imports compatible.

## Migration Plan

Add the `tags` column with an empty-array default and generate the standard SQLite migration. No backfill, tag cleanup job, or rollback data conversion is needed; rolling back drops only the new column and its values.
