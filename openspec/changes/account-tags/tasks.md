## 1. Account persistence and API

- [x] 1.1 Add account-owned JSON tags with an empty-array default and generate the SQLite migration; verify existing-account fixtures and migration tests read `[]`.
- [x] 1.2 Extend account update validation, persistence and account summary/detail responses for tag arrays; add API tests for saving, replacing, clearing and reading tags, including trim/blank/duplicate handling.
- [x] 1.3 Preserve tags in `all.ndjson` and restore them on import; test an Archant round trip and an archive without tags.
- [x] 1.4 Set `source:enable-banking` and refresh `last_sync:*` after each successful linked-account sync, including no-change reads; test that failed accounts retain their tags.

## 2. Account interface

- [x] 2.1 Add the comma-separated tag field to the account-update dialog and all locale files; verify users can save, clear and reopen the saved tag set.
- [x] 2.2 Display tags on `/accounts` using a deterministic name-derived palette with no colour editor; add tests for stable colour selection and visible account tags.

## 3. Verification

- [ ] 3.1 Run the relevant API and app tests, then the repository verification gate; verify the migration and OpenSpec change validate successfully.
