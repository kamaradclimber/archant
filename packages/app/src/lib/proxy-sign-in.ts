import type { Session } from "./auth-client";
import type { QueryClient } from "@tanstack/react-query";

import { sessionQuery, signInOptionsQuery } from "./auth-client";
import { queryKeys } from "./query-keys";

/**
 * Signing in with the identity the reverse proxy already authenticated, when
 * `AUTH_HEADER_SSO_ENABLED` is on: the server reads the proxy's headers, so the
 * page only has to ask. Nothing here knows the proxy's name — the four headers
 * and the two groups are the server's business.
 */

/** The session obtained, a refusal the proxy's groups explain, or no identity at all. */
type ProxySignIn = NonNullable<Session> | "refused" | null;

export async function signInWithProxy(queryClient: QueryClient): Promise<ProxySignIn> {
	const options = await queryClient.ensureQueryData(signInOptionsQuery);

	if (!options.headerSso) {
		return null;
	}

	// Better Auth's own endpoint, so the cookie it sets is the one a password
	// sign-in sets. `credentials` is the default for a same-origin call, and
	// stated because every later request depends on that cookie alone.
	const response = await fetch("/api/auth/sso/sign-in", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: "{}",
		credentials: "same-origin",
	}).catch(() => null);

	if (response === null || !response.ok) {
		// 403: the proxy knows them and Archant does not admit them, which the
		// sign-in page says. Anything else is no identity, so the form as before.
		return response?.status === 403 ? "refused" : null;
	}

	queryClient.removeQueries({ queryKey: queryKeys.session });

	return (await queryClient.ensureQueryData(sessionQuery)) ?? null;
}
