import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../../../vitest.setup.ts";
import { createFrankfurterProvider } from "./frankfurter.ts";

const API = "https://rates.example.test/v1";

function provider(apiUrl = API) {
	return createFrankfurterProvider({ apiUrl });
}

const request = {
	base: "EUR",
	currencies: ["USD"],
	from: "2026-09-18",
	to: "2026-09-21",
} as const;

describe("the Frankfurter exchange-rate provider", () => {
	it("returns the requested currencies' quotes, ignoring the others", async () => {
		let seen = "";
		server.use(
			http.get(`${API}/2026-09-18..2026-09-21`, ({ request: req }) => {
				seen = req.url;

				return HttpResponse.json({
					amount: 1,
					base: "EUR",
					start_date: "2026-09-18",
					end_date: "2026-09-21",
					rates: {
						"2026-09-18": { USD: 1.146, JPY: 180.94 },
						"2026-09-21": { USD: 1.149 },
					},
				});
			}),
		);

		await expect(provider(`${API}/`).dailyRates(request)).resolves.toEqual([
			{ date: "2026-09-18", currency: "USD", rate: 1_146_000_000 },
			{ date: "2026-09-21", currency: "USD", rate: 1_149_000_000 },
		]);
		expect(seen).toContain("base=EUR");
		expect(seen).toContain("symbols=USD");
	});

	it("turns a failed request, an invalid answer or a mismatched base into a provider error", async () => {
		server.use(http.get(`${API}/2026-09-18..2026-09-21`, () => HttpResponse.error()));

		await expect(provider().dailyRates(request)).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});

		server.use(
			http.get(`${API}/2026-09-18..2026-09-21`, () => new HttpResponse(null, { status: 503 })),
		);

		await expect(provider().dailyRates(request)).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});

		server.use(http.get(`${API}/2026-09-18..2026-09-21`, () => HttpResponse.text("not json")));

		await expect(provider().dailyRates(request)).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});

		server.use(
			http.get(`${API}/2026-09-18..2026-09-21`, () =>
				HttpResponse.json({ base: "USD", rates: { "2026-09-18": { USD: 1 } } }),
			),
		);

		await expect(provider().dailyRates(request)).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});

		server.use(
			http.get(`${API}/2026-09-18..2026-09-21`, () =>
				HttpResponse.json({ base: "EUR", rates: { "18/09/2026": { USD: 1 } } }),
			),
		);

		await expect(provider().dailyRates(request)).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});

		server.use(
			http.get(`${API}/2026-09-18..2026-09-21`, () =>
				HttpResponse.json({ base: "EUR", rates: { "2026-09-18": { USD: -1 } } }),
			),
		);

		await expect(provider().dailyRates(request)).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});

		server.use(
			http.get(`${API}/2026-09-18..2026-09-21`, () =>
				HttpResponse.json({ base: "EUR", rates: { "2026-09-18": { JPY: 180 } } }),
			),
		);

		await expect(provider().dailyRates(request)).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});
	});

	it("refuses a requested currency outside ISO 4217", async () => {
		server.use(
			http.get(`${API}/2026-09-18..2026-09-21`, () =>
				HttpResponse.json({ base: "EUR", rates: { "2026-09-18": { ZZZ: 1 } } }),
			),
		);

		await expect(provider().dailyRates({ ...request, currencies: ["ZZZ"] })).rejects.toMatchObject({
			code: "EXCHANGE_RATE_PROVIDER_ERROR",
		});
	});
});
