## 1. Trust and configuration

- [x] 1.1 Add `AUTH_HEADER_SSO_ENABLED` (false by default) to `validateEnv`, `.env.example` and `docs/deployment.md`, saying that it trusts identity headers and needs a proxy in `TRUSTED_PROXIES`.
- [x] 1.2 Add `proxyTrust(trustedProxies)` to `services/header-sso.ts`, matching an address against `TRUSTED_PROXIES` with `net.BlockList`, and an `app.use("/api/auth/sso/sign-in", …)` guard in `app.ts` that refuses anything else with `403`; test an unmatched peer, a `null` address and a CIDR match.
- [x] 1.3 Add `AUTH_HEADER_SSO_GROUP` and `AUTH_HEADER_SSO_ADMIN_GROUP` (defaults `parents` and `archant-admins`) to `validateEnv`, `.env.example`, `docker-compose.yml` and the variables table of `docs/deployment.md`.

## 2. Sign-in endpoint

- [x] 2.1 Add the `headerSso` plugin: `POST /sso/sign-in` parses the four headers with Zod (`Remote-User` required, groups split on commas with an optional `group:` prefix), refuses a caller outside the two configured groups, and answers `403` with no user created.
- [x] 2.2 Resolve the user by lowercase `Remote-Email` (falling back to `<Remote-User>@sso.invalid`), create it verified with the role the groups give — administrator for the very first user — or rewrite an existing role, and run `shareExistingAccounts` after a creation.
- [x] 2.3 Create the session with `internalAdapter.createSession` and `setSessionCookie` from `better-auth/cookies`, insert `login` and `jit_account_created` into `sso_audit_logs`, and return `{ session, user }`; test the cookie set on a sign-in, the role change on a second sign-in with different groups, and the audit rows.
- [x] 2.4 Add `headerSso` to `auth.signInOptions`, and to the `AuthOptions` passed by `index.ts`.
- [x] 2.5 Keep the endpoint out of reach when the plugin is absent: the guard is registered only when the feature is on, and `GET /api/sign-in-options` reports `headerSso: false` otherwise.

## 3. Interface

- [x] 3.1 Add `lib/proxy-sign-in.ts`: post to `/api/auth/sso/sign-in`, clear the cached session, read it again, and return it, or `"refused"`, or `null`.
- [x] 3.2 Call it from the `_authed` and `sign-in` `beforeLoad` guards when `signInOptions.headerSso` is true, so a proxy-authenticated visitor never sees the form, and add `signIn.proxyRefused` to both locale files for the visitor the proxy does not admit.
- [x] 3.3 Move `signInOptionsQuery` to `lib/auth-client.ts`, where the ways in belong, and keep `lib/openid-connect-client.ts` to OpenID Connect alone.

## 4. Documentation

- [x] 4.1 Record the decision under AD-13 in `docs/architecture.md`, and quote the four headers beside the Traefik `authResponseHeaders` and Authelia rule in `docs/deployment.md`, with the warning that the API port must not be reachable without the proxy, that a mismatched e-mail creates a second account, and that signing out does not stick.
- [x] 4.2 Say what is trusted in `docs/security-model.md` « Proxy sign-in », and record the feature as an extra in `docs/sure-parity.md` « Users and access ».

## 5. Verification

- [ ] 5.1 Run `pnpm test` for the API, `pnpm typecheck` and the repository verification gate; confirm `pnpm exec openspec validate sign-in-with-proxy-headers` passes.
