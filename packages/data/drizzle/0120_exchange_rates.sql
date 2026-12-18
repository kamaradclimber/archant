CREATE TABLE `exchange_rates` (
	`base_currency` text NOT NULL,
	`currency` text NOT NULL,
	`date` text NOT NULL,
	`rate` integer NOT NULL,
	`source` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`base_currency`, `currency`, `date`),
	CONSTRAINT "exchange_rates_rate_check" CHECK("exchange_rates"."rate" > 0),
	CONSTRAINT "exchange_rates_currency_check" CHECK("exchange_rates"."currency" <> "exchange_rates"."base_currency"),
	CONSTRAINT "exchange_rates_source_check" CHECK("exchange_rates"."source" in ('provider', 'manual'))
);
