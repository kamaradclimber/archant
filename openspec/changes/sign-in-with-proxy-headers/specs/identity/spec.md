## ADDED Requirements

### Requirement: Sign in behind an authenticating reverse proxy

Archant SHALL sign a visitor in without a password when `AUTH_HEADER_SSO_ENABLED` is true and the
request comes from a peer listed in `TRUSTED_PROXIES` with the identity headers the proxy adds:
`Remote-User`, `Remote-Name`, `Remote-Groups` and `Remote-Email`. Archant SHALL take the caller's
identity from the e-mail header, the name from the name header, and the role from the group list:
membership of `AUTH_HEADER_SSO_ADMIN_GROUP` makes an administrator, and of `AUTH_HEADER_SSO_GROUP` a
member. Archant SHALL admit only a caller in either configured group, and SHALL refuse one whose
peer is not a trusted proxy. The session SHALL be a Better Auth session, created and ended as any
other.

#### Scenario: Configure the proxy sign-in

- **GIVEN** `.env.example`
- **WHEN** this change ships
- **THEN** it lists `AUTH_HEADER_SSO_ENABLED`, false by default, `AUTH_HEADER_SSO_GROUP` (`parents`)
  and `AUTH_HEADER_SSO_ADMIN_GROUP` (`archant-admins`), with a comment saying that the feature trusts
  identity headers and needs its proxy in `TRUSTED_PROXIES`; the four header names stay constants in
  `services/header-sso.ts`.

#### Scenario: Refuse identity headers from another peer

- **GIVEN** `AUTH_HEADER_SSO_ENABLED=true`
- **WHEN** a request carrying `Remote-User` reaches the sign-in endpoint from a peer outside
  `TRUSTED_PROXIES`, or with no peer at all
- **THEN** it answers `403 FORBIDDEN` without creating a user or a session.

#### Scenario: Sign a household member in

- **GIVEN** a proxy-authenticated visitor in `group:parents`
- **WHEN** the interface asks for a session and finds none
- **THEN** the visitor is signed in without a form, and sees the household's shared accounts
- **AND** a first visit creates their user from the e-mail and name headers, verified, with the
  household's sharing default deciding what they see, and records `jit_account_created` then `login`
- **AND** a later visit records `login` alone.

#### Scenario: Take the administrator role from the group list

- **GIVEN** a proxy-authenticated visitor in `group:archant-admins`
- **WHEN** they sign in
- **THEN** their role is `admin`, whether the account existed or was created, and a user in both
  groups is an administrator.

#### Scenario: Follow a group change

- **GIVEN** an administrator removed from `AUTH_HEADER_SSO_ADMIN_GROUP`
- **WHEN** they next sign in through the proxy
- **THEN** their role becomes `member` at that sign-in, and an administrator restored to the group
  becomes one again
- **AND** a demotion that would leave the household with no administrator is not applied, as
  « Réglages › Membres » refuses the same change.

#### Scenario: Make the first user an administrator

- **GIVEN** an instance with no user
- **WHEN** a proxy-authenticated visitor signs in
- **THEN** the created user has the `admin` role whatever their groups, and setup is closed.

#### Scenario: Refuse a caller outside the household group

- **GIVEN** a proxy-authenticated visitor in `group:adults` only
- **WHEN** they ask for a session
- **THEN** the endpoint answers `403 FORBIDDEN`, no user is created, and the interface's sign-in page
  says their account may not use Archant.

#### Scenario: Keep the other ways in

- **GIVEN** a deployment with the proxy sign-in on
- **WHEN** a member who has a password or a passkey signs in the usual way
- **THEN** it still works while `AUTH_LOCAL_LOGIN_ENABLED` allows it, and a proxy sign-in does not
  ask for a second factor.
