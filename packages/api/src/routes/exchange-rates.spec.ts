import { eq } from "drizzle-orm";
import { testClient } from "hono/testing";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { exchangeRates } from "@archant/data/schema/exchange-rates";
import { settings } from "@archant/data/schema/settings";

import { server } from "../../vitest.setup.ts";
import { buildApp, errorBody, ownDatabase, request, useSignedInApp } from "../testing/app.ts";

useSignedInApp();

const RATES_URL = "https://api.frankfurter.dev/v1";

async function ratesApi() {
	const own = await ownDatabase();

	return { db: own.db, api: testClient(buildApp(own.db)).api["exchange-rates"] };
}

describe("GET /api/exchange-rates", () => {
	it("says exchange-rate fetching is off by default, and which host it would reach", async () => {
		const { api } = await ratesApi();

		const response = await api.$get();

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toEqual({
			data: {
				enabled: false,
				host: "api.frankfurter.dev",
				lastUpdatedAt: null,
				lastError: null,
				updating: false,
			},
		});
	});
});

describe("PUT /api/exchange-rates/settings", () => {
	it("turns fetching on, then off", async () => {
		const { api } = await ratesApi();

		const on = await api.settings.$put({ json: { enabled: true } });
		const off = await api.settings.$put({ json: { enabled: false } });

		expect([on.status, off.status]).toEqual([200, 200]);
		await expect(on.json()).resolves.toMatchObject({ data: { enabled: true } });
		await expect(off.json()).resolves.toMatchObject({ data: { enabled: false } });
	});

	it("refuses a body without a boolean", async () => {
		const { status, body } = await request("PUT", "/api/exchange-rates/settings", {
			enabled: "yes",
		});

		expect(status).toBe(400);
		expect(errorBody.parse(body).error).toMatchObject({
			code: "VALIDATION_ERROR",
			fields: [{ path: "enabled", code: "invalid_type" }],
		});
	});
});

describe("POST /api/exchange-rates/update", () => {
	it("answers EXCHANGE_RATES_DISABLED while fetching is off", async () => {
		const { api } = await ratesApi();
		const requests: string[] = [];
		server.use(
			http.get(`${RATES_URL}/*`, ({ request: req }) => {
				requests.push(req.url);

				return HttpResponse.json({ base: "EUR", rates: {} });
			}),
		);

		const response = await api.update.$post();

		expect(response.status).toBe(409);
		expect(errorBody.parse(await response.json()).error.code).toBe("EXCHANGE_RATES_DISABLED");
		expect(requests).toEqual([]);
	});

	it("fetches the foreign account's rates and answers the new state once written", async () => {
		const { db, api } = await ratesApi();
		await testClient(buildApp(db)).api.accounts.$post({
			json: {
				name: "Compte dollars",
				type: "depository",
				subtype: "checking",
				currency: "USD",
				openingBalance: "0",
				openingDate: "2026-09-01",
			},
		});
		server.use(
			http.get(`${RATES_URL}/*`, () =>
				HttpResponse.json({
					base: "EUR",
					rates: {
						"2026-09-18": { USD: 1.25 },
						"2026-09-21": { USD: 1.25 },
					},
				}),
			),
		);
		await api.settings.$put({ json: { enabled: true } });

		const response = await api.update.$post();

		expect(response.status).toBe(200);
		await expect(response.json()).resolves.toMatchObject({
			data: { enabled: true, lastUpdatedAt: Date.now(), lastError: null, updating: false },
		});
		const rows = await db.select().from(exchangeRates).where(eq(exchangeRates.currency, "USD"));
		expect(rows).toHaveLength(2);
	});

	it("answers EXCHANGE_RATE_UPDATE_IN_PROGRESS while a run holds the lease", async () => {
		const { db, api } = await ratesApi();
		const now = Date.now();
		await api.settings.$put({ json: { enabled: true } });
		await db
			.insert(settings)
			.values({ key: "exchange_rates_started_at", value: String(now - 60_000), updatedAt: now });

		const response = await api.update.$post();

		expect(response.status).toBe(409);
		expect(errorBody.parse(await response.json()).error.code).toBe(
			"EXCHANGE_RATE_UPDATE_IN_PROGRESS",
		);
	});
});
