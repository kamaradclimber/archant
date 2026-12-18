import type { InferResponseType } from "hono/client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export type ExchangeRateStatusData = InferResponseType<
	(typeof api)["exchange-rates"]["$get"],
	200
>["data"];

const UPDATE_POLL_MS = 2000;

/** Whether exchange rates are fetched, from which host, and the last run. */
export function useExchangeRates() {
	return useQuery({
		queryKey: queryKeys.exchangeRates.status,
		queryFn: async () => (await unwrap(api["exchange-rates"].$get())).data,
		refetchInterval: (query) => (query.state.data?.updating === true ? UPDATE_POLL_MS : false),
	});
}

/** Turns exchange-rate fetching on or off; the answer is the new state. */
export function useSetExchangeRatesEnabled() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (enabled: boolean) =>
			(await unwrap(api["exchange-rates"].settings.$put({ json: { enabled } }))).data,
		onSuccess: (status) => {
			queryClient.setQueryData(queryKeys.exchangeRates.status, status);
			// The next load converts accounts whose rates are now available.
			void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
		},
	});
}

/** « Mettre à jour les taux »: answers once the run is over, with the new state. */
export function useUpdateExchangeRates() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async () => (await unwrap(api["exchange-rates"].update.$post())).data,
		onSuccess: async (status) => {
			queryClient.setQueryData(queryKeys.exchangeRates.status, status);
			await queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
		},
		onError: async () => {
			await queryClient.invalidateQueries({ queryKey: queryKeys.exchangeRates.status });
		},
	});
}
