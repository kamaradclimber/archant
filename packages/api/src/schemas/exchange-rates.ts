import { z } from "zod";

/** « Réglages › Placements »' exchange-rate switch. */
export const exchangeRateSettingsSchema = z.object({ enabled: z.boolean() });
