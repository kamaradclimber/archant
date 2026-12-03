## ADDED Requirements

### Requirement: Account tags

Archant SHALL let users with permission to edit an account assign and remove tags in the account-update dialog. Tags SHALL be stored with their account; removing a tag from the last account using it SHALL leave no standalone tag record. The accounts list SHALL return and display each account's tags with a stable colour derived from the tag name. Users SHALL NOT need to manage tag colours. Archant's full export SHALL preserve account tags, and importing that export SHALL restore them. An import without Archant account tags SHALL leave the imported account untagged.

#### Scenario: An account's tags are edited

- **WHEN** a user with permission saves a changed set of tags in the account-update dialog
- **THEN** the account and account-list responses contain the saved tags

#### Scenario: A tag is removed from its last account

- **WHEN** a tag is removed from the last account whose tag set contains it
- **THEN** no standalone tag remains in the household

#### Scenario: Tags are shown on the accounts page

- **WHEN** a user opens `/accounts`
- **THEN** each account row displays its tags with colours that remain consistent for the same tag name
- **AND** no interface for editing tag colours is shown

#### Scenario: Account tags survive an Archant export and import

- **WHEN** an administrator exports a household containing tagged accounts and imports the Archant archive into another household
- **THEN** the imported accounts retain their tag names
- **AND** an archive without Archant account tags imports those accounts with no tags

### Requirement: Enable Banking sync tags

Archant SHALL set `source:enable-banking` on each linked account whose Enable Banking sync succeeds and SHALL replace any existing `last_sync:*` tag with the successful sync's UTC ISO 8601 timestamp at second precision. It SHALL preserve all other account tags. A successful sync SHALL refresh the timestamp even when the bank returns no new transactions. An account whose sync fails SHALL retain its existing tags.

#### Scenario: A linked account sync succeeds

- **WHEN** Enable Banking successfully syncs a linked account
- **THEN** the account has exactly one `source:enable-banking` tag
- **AND** it has one `last_sync:<UTC timestamp>` tag reflecting the sync
- **AND** all unrelated tags remain unchanged

#### Scenario: A successful sync returns no new transactions

- **WHEN** Enable Banking successfully reads an account but the ledger has no new transactions
- **THEN** the account's `last_sync:*` tag is refreshed

#### Scenario: One linked account fails in a multi-account sync

- **WHEN** Enable Banking syncs several linked accounts and one account fails
- **THEN** successfully synced accounts receive the source and refreshed last-sync tags
- **AND** the failed account's tags remain unchanged
