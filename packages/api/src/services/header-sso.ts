import type { ServiceDeps } from "./deps.ts";
import type { BetterAuthPlugin } from "better-auth";

import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, count, eq, ne } from "drizzle-orm";
import { BlockList, isIP } from "node:net";
import { z } from "zod";

import { ssoAuditLogs, users } from "@archant/data/schema/auth";
import type { UserRole } from "@archant/data/user-roles";

import { firstNameSchema } from "../schemas/setup.ts";
import { shareExistingAccounts } from "./account-access.ts";
import { hasUser } from "./setup.ts";

/**
 * Signing in with the identity a reverse proxy already authenticated (Authelia
 * behind Traefik, in the household this was written for) instead of with a
 * password. The proxy adds the caller's name, groups and address to the request
 * it forwards; this reads them and lets Better Auth mint the session, so the
 * cookie is the one a password sign-in writes and every rule downstream — roles,
 * account access, assistants, API tokens — applies unchanged (AD-13).
 *
 * The headers are worth an administrator's session, so nothing here decides
 * whether to believe them: `app.ts` refuses the endpoint to every peer but
 * `TRUSTED_PROXIES`, and `AUTH_HEADER_SSO_ENABLED` keeps the whole path off a
 * build that is not behind such a proxy.
 */
export type HeaderSsoConfig = {
	/** Membership admits the caller: `AUTH_HEADER_SSO_GROUP`. */
	group: string;
	/** Membership makes them an administrator: `AUTH_HEADER_SSO_ADMIN_GROUP`. */
	adminGroup: string;
};

/** The endpoint the interface calls, outside the API envelope as Better Auth's are. */
export const HEADER_SSO_SIGN_IN = "/api/auth/sso/sign-in";

/**
 * The headers the proxy adds, as Authelia names them. Lowercase because
 * `Headers.get` is case-insensitive either way, and changed by editing this
 * object: a deployment's proxy is not a setting.
 */
const HEADERS = {
	user: "remote-user",
	name: "remote-name",
	groups: "remote-groups",
	email: "remote-email",
} as const;

/** RFC 6761's reserved suffix: an address no proxy can deliver mail to, and no one else holds. */
const NO_ADDRESS_DOMAIN = "sso.invalid";

const network = (version: number): "ipv4" | "ipv6" => (version === 6 ? "ipv6" : "ipv4");

/** `::ffff:10.42.0.5` and `fe80::1%eth0`, as Node writes a socket's address, unwrapped. */
function bareAddress(address: string): string {
	const mapped = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;

	return mapped.split("%")[0] ?? mapped;
}

/**
 * Whether `address` names one of the proxies whose headers are believed:
 * `TRUSTED_PROXIES`, the list `x-forwarded-for` is already walked past, because
 * it answers the same question — which hop is ours. Built once, then asked on
 * each proxy sign-in; an entry Node cannot read trusts nobody, the safe half of
 * a surprise, and `validateEnv` has already refused the malformed ones.
 */
export function proxyTrust(
	trustedProxies: readonly string[],
): (address: string | undefined) => boolean {
	const proxies = new BlockList();

	for (const entry of trustedProxies) {
		const slash = entry.indexOf("/");
		const base = slash === -1 ? entry : entry.slice(0, slash);
		const prefix = slash === -1 ? undefined : entry.slice(slash + 1);
		const version = isIP(base);

		if (version === 0) {
			continue;
		}

		try {
			if (prefix === undefined) {
				proxies.addAddress(base, network(version));
			} else {
				proxies.addSubnet(base, Number(prefix), network(version));
			}
		} catch {
			continue;
		}
	}

	return (address) => {
		if (address === undefined || address === "") {
			return false;
		}

		const bare = bareAddress(address);
		const version = isIP(bare);

		return version !== 0 && proxies.check(bare, network(version));
	};
}

/** `Remote-Groups`, which Authelia writes comma-separated, each entry optionally as `group:name`. */
function groupsOf(raw: string): string[] {
	return raw
		.split(",")
		.map((entry) =>
			entry
				.trim()
				.replace(/^group:/iu, "")
				.trim(),
		)
		.filter((entry) => entry !== "");
}

/**
 * What the proxy said. `Remote-User` alone is required: a proxy that sends no
 * name still signs someone in, and one that sends no address still yields a
 * distinct account rather than an error.
 */
const reported = z.object({
	user: z.string().trim().min(1).max(120),
	name: firstNameSchema.catch(""),
	groups: z.string().max(4096).default(""),
	email: z.email().max(254).optional(),
});

/**
 * The address the account is keyed on. Keyed on it rather than on the username
 * so that an account created at setup, or by an invitation, is adopted where the
 * proxy sends its address, instead of a second one appearing beside it.
 */
function addressOf(who: z.infer<typeof reported>): string {
	if (who.email !== undefined) {
		return who.email.toLowerCase();
	}

	const local = who.user
		.toLowerCase()
		.replace(/[^a-z0-9._+-]+/gu, "-")
		.slice(0, 64);

	return `${local === "" ? "sso" : local}@${NO_ADDRESS_DOMAIN}`;
}

/**
 * Whether an administrator other than `userId` exists. « Réglages › Membres »
 * demotes only while one remains (AD-21), and a group list is held to the same
 * rule: it must not lock the household out of an instance.
 */
async function anotherAdmin(db: ServiceDeps["db"], userId: string): Promise<boolean> {
	const rows = await db
		.select({ admins: count() })
		.from(users)
		.where(and(eq(users.role, "admin"), ne(users.id, userId)));

	return (rows[0]?.admins ?? 0) > 0;
}

export function headerSso(db: ServiceDeps["db"], config: HeaderSsoConfig): BetterAuthPlugin {
	const roleFor = (groups: readonly string[]): UserRole =>
		groups.includes(config.adminGroup) ? "admin" : "member";
	// Either configured group admits: an administrator who is not in the
	// household group would otherwise be refused by the role they were given.
	const admitted = (groups: readonly string[]) =>
		groups.includes(config.group) || groups.includes(config.adminGroup);

	return {
		id: "archant-header-sso",
		endpoints: {
			signInWithHeaders: createAuthEndpoint("/sso/sign-in", { method: "POST" }, async (ctx) => {
				// The request's own headers: `ctx.headers` carries each value twice,
				// better-call having merged the request's copy into it, and a doubled
				// address is not one. Without a request there is no proxy at all.
				const forwarded = ctx.request?.headers;
				const who = reported.safeParse({
					user: forwarded?.get(HEADERS.user) ?? "",
					name: forwarded?.get(HEADERS.name) ?? undefined,
					groups: forwarded?.get(HEADERS.groups) ?? "",
					email: forwarded?.get(HEADERS.email) ?? undefined,
				});
				if (!who.success) {
					throw new APIError("UNAUTHORIZED", {
						code: "HEADER_SSO_NO_IDENTITY",
						message: "No proxy identity accompanies this request.",
					});
				}

				const groups = groupsOf(who.data.groups);
				if (!admitted(groups)) {
					throw new APIError("FORBIDDEN", {
						code: "HEADER_SSO_NOT_ADMITTED",
						message: "This account is not a member of the Archant group.",
					});
				}

				const { internalAdapter } = ctx.context;
				const email = addressOf(who.data);
				const existing = await internalAdapter.findUserByEmail(email);
				// The first user is an administrator whatever the groups say, as setup
				// creates one: otherwise a misnamed group would leave an instance with
				// no administrator at all, and no way in to name it.
				const role: UserRole =
					existing === null && !(await hasUser({ db })) ? "admin" : roleFor(groups);

				/** The account this identity owns, created or brought up to the groups. */
				const resolve = async () => {
					if (existing !== null) {
						// The group list is the source of truth in both directions: leaving
						// the administrator group demotes at the next sign-in.
						const kept = z.object({ role: z.string() }).safeParse(existing.user).data?.role;

						if (kept === role) {
							return { user: existing.user, arrived: false };
						}

						// An emptied or renamed administrator group would otherwise lock
						// the household out, its only administrator just signed in.
						if (kept === "admin" && !(await anotherAdmin(db, existing.user.id))) {
							ctx.context.logger.warn(
								"proxy sign-in kept the last administrator: no other administrator exists",
							);

							return { user: existing.user, arrived: false };
						}

						return {
							user: await internalAdapter.updateUser(existing.user.id, { role }),
							arrived: false,
						};
					}

					const user = await internalAdapter.createUser(
						{ email, name: who.data.name, emailVerified: true, role },
						{ method: "reverse-proxy" },
					);
					// An invited account's treatment: the household's sharing default
					// decides what a new member sees, never a silent grant.
					await db.transaction((tx) => shareExistingAccounts(tx, { id: user.id, role }), {
						behavior: "immediate",
					});

					return { user, arrived: true };
				};
				const { user, arrived } = await resolve();

				const session = await internalAdapter.createSession(user.id);
				await setSessionCookie(ctx, { session, user });
				await db.insert(ssoAuditLogs).values([
					...(arrived
						? [
								{
									id: crypto.randomUUID(),
									eventType: "jit_account_created" as const,
									userId: user.id,
								},
							]
						: []),
					{ id: crypto.randomUUID(), eventType: "login" as const, userId: user.id },
				]);

				return ctx.json({ session, user });
			}),
		},
	};
}
