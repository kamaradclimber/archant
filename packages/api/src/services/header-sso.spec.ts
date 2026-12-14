import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { ssoAuditLogs, users } from "@archant/data/schema/auth";
import { accountShares } from "@archant/data/schema/sharing";

import { createLogger } from "../lib/logger.ts";
import { valid } from "../testing/app.ts";
import {
	buildTestApp,
	cookieOf,
	setUpAndSignIn,
	TEST_ORIGIN,
	type TestApp,
} from "../testing/auth.ts";
import { createTempDatabase, type TempDatabase } from "../testing/temp-database.ts";
import { proxyTrust, type HeaderSsoConfig } from "./header-sso.ts";

const config: HeaderSsoConfig = { group: "parents", adminGroup: "archant-admins" };

/** Traefik's pod, as the household's cluster addresses it. */
const PROXY = "10.42.0.5";
const PROXIES = ["10.42.0.0/16"];

const identity = (overrides: Record<string, string> = {}) => ({
	"remote-user": "kamaradclimber",
	"remote-name": "Kamarad",
	"remote-groups": "group:parents",
	"remote-email": "Me@Familleseux.test",
	...overrides,
});

const session = z.object({
	user: z.object({ email: z.string(), name: z.string(), role: z.string() }),
});

let temp: TempDatabase | undefined;

afterEach(async () => {
	await temp?.dispose();
	temp = undefined;
});

async function serve(
	overrides: { peer?: string; trustedProxies?: string[]; headerSso?: HeaderSsoConfig } = {},
) {
	temp = await createTempDatabase();
	const app = buildTestApp(temp.db, createLogger("silent"), undefined, {
		peer: PROXY,
		trustedProxies: PROXIES,
		headerSso: config,
		...overrides,
	});

	return { db: temp.db, app };
}

const post = (app: TestApp, headers: Record<string, string> = {}) =>
	app.request("/api/auth/sso/sign-in", {
		method: "POST",
		headers: { "content-type": "application/json", origin: TEST_ORIGIN, ...headers },
		body: "{}",
	});

/** The user a session cookie names, read through Better Auth as the interface does. */
async function signedIn(app: TestApp, response: Response) {
	const cookie = cookieOf(response);
	const answer = await app.request("/api/auth/get-session", { headers: { cookie } });

	expect(answer.status).toBe(200);

	return session.parse(await answer.json());
}

const audited = (db: TempDatabase["db"]) =>
	db
		.select({ eventType: ssoAuditLogs.eventType })
		.from(ssoAuditLogs)
		.then((rows) => rows.map((row) => row.eventType));

describe("proxyTrust", () => {
	const trusts = proxyTrust(["10.42.0.0/16", "127.0.0.1", "::1"]);

	it("believes an address inside a trusted range or named outright", () => {
		expect(trusts("10.42.7.9")).toBe(true);
		expect(trusts("127.0.0.1")).toBe(true);
		expect(trusts("::1")).toBe(true);
	});

	it("counts every family Node reports the peer in", () => {
		expect(trusts("::ffff:10.42.7.9")).toBe(true);
		expect(trusts("fe80::1%eth0")).toBe(false);
	});

	it("believes nobody else, nor a request with no peer", () => {
		expect(trusts("10.43.0.5")).toBe(false);
		expect(trusts("203.0.113.12")).toBe(false);
		expect(trusts(undefined)).toBe(false);
		expect(trusts("")).toBe(false);
	});
});

describe("the proxy sign-in", () => {
	it("signs the first caller in, as an administrator whatever the groups say", async () => {
		const { db, app } = await serve();

		const response = await post(app, identity());

		expect(response.status).toBe(200);
		expect(cookieOf(response)).toContain("session_token");
		// The address is stored as Better Auth stores every address; the name as
		// the proxy wrote it.
		await expect(signedIn(app, response)).resolves.toEqual({
			user: { email: "me@familleseux.test", name: "Kamarad", role: "admin" },
		});
		expect(await db.select({ emailVerified: users.emailVerified }).from(users)).toEqual([
			{ emailVerified: true },
		]);
		expect(await audited(db)).toEqual(["jit_account_created", "login"]);
	});

	it("refuses a peer that is not a trusted proxy, and creates nothing", async () => {
		const { db, app } = await serve({ peer: "203.0.113.12" });

		const response = await post(app, identity());

		expect(response.status).toBe(403);
		expect(cookieOf(response)).toBe("");
		expect(await db.select().from(users)).toEqual([]);
		expect(await audited(db)).toEqual([]);
	});

	it("refuses a request the proxy did not identify", async () => {
		const { db, app } = await serve();

		const response = await post(app, {});

		expect(response.status).toBe(401);
		expect(await db.select().from(users)).toEqual([]);
	});

	it("refuses a group that is not the household's", async () => {
		const { db, app } = await serve();

		const response = await post(app, identity({ "remote-groups": "group:adults,group:admins" }));

		expect(response.status).toBe(403);
		expect(await db.select().from(users)).toEqual([]);
		expect(await audited(db)).toEqual([]);
	});

	it("takes the role from the groups on every sign-in, in both directions", async () => {
		const { db, app } = await serve();
		await post(app, identity());
		const member = identity({ "remote-email": "member@familleseux.test" });

		expect((await signedIn(app, await post(app, member))).user.role).toBe("member");
		expect(
			(await signedIn(app, await post(app, member))).user.role, // still a member
		).toBe("member");
		expect(
			(
				await signedIn(
					app,
					await post(app, { ...member, "remote-groups": "group:parents,group:archant-admins" }),
				)
			).user.role,
		).toBe("admin");
		// Leaving the group demotes at the next sign-in: the list is the truth.
		expect((await signedIn(app, await post(app, member))).user.role).toBe("member");
		// Two accounts, never a new one for a known address; the audit trail's own
		// shape is the first test's.
		expect(await db.select({ role: users.role }).from(users)).toHaveLength(2);
	});

	it("keeps the last administrator when the groups would demote them", async () => {
		const { db, app } = await serve();
		await post(app, identity());

		// Nobody is in the administrator group any more: the household keeps the
		// one administrator it has, as « Réglages › Membres » refuses the same
		// demotion.
		expect((await signedIn(app, await post(app, identity()))).user.role).toBe("admin");

		// Once a second administrator exists, the group list decides again.
		await post(
			app,
			identity({
				"remote-email": "other@familleseux.test",
				"remote-groups": "group:parents,group:archant-admins",
			}),
		);
		expect((await signedIn(app, await post(app, identity()))).user.role).toBe("member");
		await expect(db.select({ role: users.role }).from(users)).resolves.toHaveLength(2);
	});

	it("shares the household's accounts with a member it creates", async () => {
		const { db, app } = await serve();
		const admin = await setUpAndSignIn(app);
		const opened = await app.request("/api/accounts", {
			method: "POST",
			headers: { "content-type": "application/json", origin: TEST_ORIGIN, cookie: admin },
			body: JSON.stringify(valid),
		});

		expect(opened.status).toBe(201);
		expect(await db.select().from(accountShares)).toEqual([]);

		await post(app, identity({ "remote-email": "member@familleseux.test" }));

		// The household's sharing default is "shared": a member who arrives sees
		// what the household already had, as an invited one does.
		await expect(db.select().from(accountShares)).resolves.toMatchObject([
			{ permission: "read_write", includeInFinances: true },
		]);
	});
});
