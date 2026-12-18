import type { IsoDate } from "../../domain/dates.ts";

import { z } from "zod";

import type { Rate } from "@archant/data/exchange-rates";
import { parseRate } from "@archant/data/exchange-rates";
import type { CurrencyCode } from "@archant/data/money";
import { isCurrencyCode } from "@archant/data/money";

import { AppError } from "../../lib/errors.ts";

const TIMEOUT_MS = 10_000;

export const EXCHANGE_RATE_PROVIDER_IDS = ["frankfurter"] as const;

type ExchangeRateProviderId = (typeof EXCHANGE_RATE_PROVIDER_IDS)[number];

/** One currency's quote on one day, in the provider's direction: units per one base unit. */
type RateQuote = { date: IsoDate; currency: CurrencyCode; rate: Rate };

type ExchangeRateRequest = {
	base: string;
	currencies: readonly string[];
	from: IsoDate;
	to: IsoDate;
};

/**
 * The exchange-rate port. An adapter never touches the database and throws
 * only `AppError`s: `EXCHANGE_RATE_PROVIDER_ERROR` when the provider fails or
 * answers what its schema does not allow, never carrying the provider's body.
 */
export type ExchangeRateProvider = {
	id: ExchangeRateProviderId;
	dailyRates: (request: ExchangeRateRequest) => Promise<RateQuote[]>;
};

export type ExchangeRateProviderConfig = {
	/** `EXCHANGE_RATE_API_URL`. */
	apiUrl: string;
};

const responseSchema = z.object({
	base: z.string(),
	rates: z.record(z.string(), z.record(z.string(), z.number())),
});

const providerError = () =>
	new AppError("EXCHANGE_RATE_PROVIDER_ERROR", "The exchange-rate provider request failed.");

const withoutTrailingSlashes = (url: string) => url.replace(/\/+$/u, "");

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** Frankfurter, the ECB's daily reference rates, behind the exchange-rate port. */
export function createFrankfurterProvider(
	config: ExchangeRateProviderConfig,
): ExchangeRateProvider {
	const base = withoutTrailingSlashes(config.apiUrl);

	async function dailyRates(request: ExchangeRateRequest): Promise<RateQuote[]> {
		const symbols = request.currencies.map(encodeURIComponent).join(",");
		const url = `${base}/${request.from}..${request.to}?base=${encodeURIComponent(request.base)}&symbols=${symbols}`;
		let response: Response;

		try {
			response = await fetch(url, {
				headers: { accept: "application/json" },
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
		} catch {
			throw providerError();
		}

		const body: unknown = await response.json().catch(() => null);

		if (!response.ok) {
			throw providerError();
		}

		const parsed = responseSchema.safeParse(body);

		if (!parsed.success || parsed.data.base !== request.base) {
			throw providerError();
		}

		const requested = new Set(request.currencies);
		const quotes: RateQuote[] = [];

		for (const [date, row] of Object.entries(parsed.data.rates)) {
			if (!ISO_DATE.test(date)) {
				throw providerError();
			}

			for (const [currency, value] of Object.entries(row)) {
				if (!requested.has(currency)) {
					continue;
				}

				const rate = parseRate(String(value));

				if (rate === null || !isCurrencyCode(currency)) {
					throw providerError();
				}

				quotes.push({ date, currency, rate });
			}
		}

		if (quotes.length === 0) {
			throw providerError();
		}

		return quotes;
	}

	return { id: "frankfurter", dailyRates };
}
