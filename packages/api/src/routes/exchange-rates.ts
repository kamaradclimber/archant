import type { ExchangeRateDeps } from "../services/exchange-rates.ts";

import { Hono } from "hono";

import { validated } from "../lib/validated.ts";
import { exchangeRateSettingsSchema } from "../schemas/exchange-rates.ts";
import {
	exchangeRateStatus,
	setExchangeRatesEnabled,
	updateExchangeRates,
} from "../services/exchange-rates.ts";
import { requireRole } from "./middleware/roles.ts";

/**
 * « Réglages › Placements » › exchange rates. Only an administrator manages
 * fetching (AD-21).
 */
export function exchangeRatesRoutes(deps: ExchangeRateDeps) {
	return new Hono()
		.use(requireRole("admin"))
		.get("/", async (c) => c.json({ data: await exchangeRateStatus(deps) }, 200))
		.put("/settings", validated("json", exchangeRateSettingsSchema), async (c) =>
			c.json({ data: await setExchangeRatesEnabled(deps, c.req.valid("json").enabled) }, 200),
		)
		.post("/update", async (c) => c.json({ data: await updateExchangeRates(deps) }, 200));
}
