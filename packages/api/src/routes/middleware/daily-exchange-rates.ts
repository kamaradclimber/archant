import type { DailyExchangeRateRun } from "../../services/exchange-rates.ts";
import type { ExchangeRateDeps } from "../../services/exchange-rates.ts";

import { createMiddleware } from "hono/factory";

import { codeOf } from "../../services/bank-connections.ts";
import { startDailyExchangeRates } from "../../services/exchange-rates.ts";
import { isPublicPath } from "./auth.ts";

/**
 * The first visit of the day fetches the day's exchange rates, after prices:
 * the lease is taken before the route answers, so a status read already says
 * a run is on; the provider is read once it has answered. Never fails the
 * request it rides on. Reads only, so the button's own `POST` never finds the
 * lease taken by itself.
 */
export function dailyExchangeRates(deps: ExchangeRateDeps) {
	return createMiddleware(async (c, next) => {
		if (c.req.method !== "GET" || isPublicPath(c.req.path)) {
			await next();
			return;
		}

		let daily: DailyExchangeRateRun | null = null;

		try {
			daily = await startDailyExchangeRates(deps);
		} catch (error) {
			deps.logger.error({ code: codeOf(error) }, "daily exchange-rate update failed to start");
		}

		try {
			await next();
		} finally {
			void daily?.run();
		}
	});
}
