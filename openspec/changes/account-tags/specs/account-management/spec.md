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
