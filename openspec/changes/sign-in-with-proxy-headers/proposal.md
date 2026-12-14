## Why

The household already authenticates once, at the reverse proxy in front of Archant (Authelia behind
Traefik). Keeping a second password in Archant means a second credential to remember, rotate and
recover, for a service no one can reach without the first one already. The proxy already knows who
the caller is and what they may do: it forwards `Remote-User`, `Remote-Name`, `Remote-Groups` and
`Remote-Email`, and these headers are the only identity Archant needs.

This change is built for one private fork. The header names are constants in one module and never
settings; the three things a self-hoster can get wrong — whether such a proxy is in front, which group
is admitted, which group administers — are environment variables, so a server that trusts these
headers while not sitting behind one does not let any caller become an administrator, and a renamed
group does not need a code change.

## What Changes

- Sign a visitor in automatically when `AUTH_HEADER_SSO_ENABLED=true` and the request carries the
  proxy's identity headers from a trusted peer.
- Create the user on first sight and derive their role from their groups on every sign-in, so leaving
  the administrator group demotes at the next one.
- Refuse a caller outside the allowed groups, and any request whose peer is not a trusted proxy.
- Keep Better Auth's session: the proxy decides who the caller is, Better Auth issues the cookie, so
  every existing rule (roles, account access, API tokens, assistants) applies unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `identity`: a visitor authenticated by a trusted reverse proxy signs in without a password, is
  created on first sight, and takes their role from the proxy's groups.

## Impact

- `@archant/api`: one Better Auth plugin and one peer check, `AUTH_HEADER_SSO_ENABLED`,
  `AUTH_HEADER_SSO_GROUP`, `AUTH_HEADER_SSO_ADMIN_GROUP`, a field in `GET /api/sign-in-options`.
- `@archant/app`: one helper and two route guards, so a visitor never sees the sign-in form.
- `packages/data`: nothing. No column, no migration, no new dependency. Sign-in events reuse
  `sso_audit_logs`' existing event types.
- Documentation: `.env.example`, `docs/deployment.md`, `docs/architecture.md` (AD-13).
