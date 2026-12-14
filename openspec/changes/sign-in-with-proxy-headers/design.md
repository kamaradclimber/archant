## Context

Users and sessions belong to Better Auth (AD-13). Archant already has two ways in — a password, and
OpenID Connect through `services/openid-provider.ts` — and both end with a session cookie that
`requireSession` reads. Nothing downstream knows how the cookie was obtained, which is what makes a
third entry point cheap.

Authelia behind Traefik (`services/openid-connect.ts` is unrelated; see the private infrastructure
repository) authenticates the caller before the request reaches Archant and adds four headers:

| Header          | Example                      | Use                     |
| --------------- | ---------------------------- | ----------------------- |
| `Remote-User`   | `kamaradclimber`             | fallback when no e-mail |
| `Remote-Name`   | `Kamarad Climber`            | `users.name`            |
| `Remote-Groups` | `group:parents,group:admins` | role and admission      |
| `Remote-Email`  | `me@familleseux.net`         | the account's identity  |

Traefik's `authResponseHeaders` overwrites whatever the browser sent under those names, and the
`AUTH_HEADER_SSO_ENABLED` check is off by default, so a build that is not behind such a proxy is not
affected.

The header names are ours to write and never change in a deployment, so they stay constants in
`services/header-sso.ts`. The groups are the directory's, where `archant-admins` is one of many and
the household's naming is its own, so the two that decide anything are variables:

| Variable                      | Default          | Meaning                           |
| ----------------------------- | ---------------- | --------------------------------- |
| `AUTH_HEADER_SSO_ENABLED`     | `false`          | trust the headers at all          |
| `AUTH_HEADER_SSO_GROUP`       | `parents`        | membership admits the caller      |
| `AUTH_HEADER_SSO_ADMIN_GROUP` | `archant-admins` | membership makes an administrator |

A group name is compared without Authelia's `group:` prefix, which `Remote-Groups` carries per entry
and which some versions omit; both spellings match.

## Goals / Non-Goals

**Goals:** One identity, kept by the proxy; a session Better Auth still owns; a role that follows the
group list; the smallest possible surface — one plugin, one middleware, one interface helper, three
variables, no migration.

**Non-Goals:** A settings page, a per-provider abstraction, a mapping table between proxy users and
Archant users, configurable header names, per-user group exemptions, or support for proxies other than
this one. No second factor in Archant for a proxy sign-in: the proxy authenticated the caller.

## Decisions

- **Let Better Auth mint the session, as for a password.** The plugin below adds one endpoint,
  `POST /api/auth/sso/sign-in` (path `/sso/sign-in` under the `/api/auth` base), which calls
  `internalAdapter.createUser`/`updateUser`, `internalAdapter.createSession` and Better Auth's own
  `setSessionCookie`. The cookie is therefore the same cookie a password sign-in writes, with the same
  attributes, integration with `getSession`, and `signOut`. Hand-rolling a cookie would break the
  broken-out contract of AD-13 and silently lose session refresh.

- **Trust the peer, not the header.** The endpoint only runs for a TCP peer listed in
  `TRUSTED_PROXIES` — the same list that already says which hop `x-forwarded-for` may be believed
  from, because it is the same question. The check is a Hono middleware in front of the Better Auth
  handler, `app.use("/api/auth/sso/sign-in", …)`, since it is the only layer that sees the socket;
  `clientAddress` gives it, and `net.BlockList` does the CIDR match. No peer, or a peer outside the
  list: `403`, and no session. `AUTH_HEADER_SSO_ENABLED` then turns the whole path on, so a fork
  that stops using the proxy is one variable away from the previous behaviour.

- **Key the account on the verified e-mail.** `Remote-Email`, lowercased, is matched against
  `users.email`: an existing account — the one created at setup, or by an invitation — is adopted
  rather than duplicated, and only an unknown address creates a user. Keying on `Remote-User` would
  need a `auth_accounts` row and a linking rule for the accounts that already exist; an e-mail match
  does the same job with a lookup, and the proxy is the trusted party that supplies it. Without the
  e-mail header, the address is `<Remote-User>@sso.invalid` (RFC 6761's `.invalid`), so a
  misconfigured proxy still yields a working, distinct account instead of an error.

- **Derive the role from the groups on every sign-in.** `AUTH_HEADER_SSO_ADMIN_GROUP` gives `admin`,
  its absence gives `member`, and a user in both configured groups is an administrator. The role is
  written at every sign-in, in both directions: removing someone from the administrator group
  demotes them at their next sign-in, and putting them back promotes them. The group list is the
  source of truth, and no Archant screen may contradict it. One exception, the one
  « Réglages › Membres » already makes (AD-21): a demotion that would leave the household with no
  administrator is refused, and logged, because an emptied or renamed group would otherwise lock
  everyone out of an instance whose only administrator had just signed in.

- **Admit only the household group.** `AUTH_HEADER_SSO_GROUP` is required as well, so that loosening
  the proxy's own rule (a `one_factor` for any account, say) still leaves Archant to that group
  alone. This is the allowlist of last resort, not a second policy: a user outside it is refused with
  `403`.

- **Make the first user an administrator, whatever the groups.** A fresh instance behind the proxy
  would otherwise be administered by whoever happens to be in the administrator group first — or by
  nobody, if `AUTH_HEADER_SSO_ADMIN_GROUP` is misnamed. This mirrors setup, which creates the
  administrator, and keeps a lockout recoverable; the cost is one `hasUser` query on a path that runs
  once per sign-in.

- **Treat a created user as an invited one.** `shareExistingAccounts` runs after creation, so the
  household's sharing default decides what they see, exactly as for an OpenID Connect account.
  `users.emailVerified` is true: the proxy vouched for the address.

- **Sign in from the interface's route guards, not from a button.** `GET /api/sign-in-options` gains
  `headerSso`. The `_authed` and `sign-in` guards call one helper when it is true: it posts to the
  endpoint, clears the cached session and reads it again. A visitor therefore never sees a form, not
  even on a first launch, and a visitor the proxy does not vouch for falls back to the form that is
  already there. No new page, no new route, no new string that needs translating beyond the failure
  message.

- **Record the sign-in in `sso_audit_logs`.** `login`, and `jit_account_created` when a user is
  created, are existing event types, so the history stays in one table and no migration is needed.

## Risks / Trade-offs

- **These headers are an administrator-level secret.** A request that reaches the API port directly,
  from a peer inside `TRUSTED_PROXIES`, can claim any identity. Mitigations: the container publishes
  its port on loopback only, the flag is opt-in, and the deployment page says the API must not be
  reachable without the proxy. On Kubernetes, the trust list is the pod network, so any pod there
  is trusted; that is the cluster's own boundary, not Archant's.

- **Emails must line up.** An existing account whose address differs from the one the provider sends
  is not adopted: a second user appears beside it. The fix is a one-line `UPDATE users SET email`,
  and the deployment page says so.

- **Signing out does not stick.** The cookie goes, and the next page load signs the same person back
  in through the proxy. That is the nature of proxy authentication; the button still ends the session
  everywhere else, and the deployment page states it.

- **No second factor inside Archant.** A password or a passkey still works for anyone who has one
  (`AUTH_LOCAL_LOGIN_ENABLED`), but a proxy sign-in skips the two-factor challenge: the proxy's
  policy is the one that applies.

## Migration Plan

Set `AUTH_HEADER_SSO_ENABLED=true` and keep the proxy in `TRUSTED_PROXIES`, in that order: enabled
first without a trusted peer serves nothing, which is the safe direction. The two group variables
keep their defaults unless the directory names differ. The first visit creates the account. Roll back
by unsetting `AUTH_HEADER_SSO_ENABLED`: the users and sessions created stay valid, and a password or
OpenID Connect sign-in takes over.

## Deployment

Behind Authelia, the Archant-side addition is one variable, since the two group defaults are the
household's own names:

```yaml
- name: AUTH_HEADER_SSO_ENABLED
  value: "true"
- name: TRUSTED_PROXIES # already set: Traefik's pod network
  value: 10.42.0.0/16,10.43.0.0/16
# Optional, when the directory names them otherwise:
# - name: AUTH_HEADER_SSO_GROUP
#   value: parents
# - name: AUTH_HEADER_SSO_ADMIN_GROUP
#   value: archant-admins
```

The proxy side already copies the four headers (`authResponseHeaders` in the `authelia-forward`
Traefik middleware). The Authelia rule for `finances.familleseux.net` stays `group:parents`; Archant
refuses the same names a second time, and needs the `archant-admins` group to hold whoever
administers Archant.
