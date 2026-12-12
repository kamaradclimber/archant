import type { InferResponseType } from "hono/client";

import { useQuery } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export type PerformanceData = InferResponseType<
	(typeof api.accounts)[":id"]["performance"]["$get"],
	200
>["data"];

/**
 * An investment account's performance, as « Performance » reads it. Computed on
 * every request by the API, so a transaction, a category or a snapshot written
 * since the last read changes the figures; every account write invalidates
 * `detail(id)`, which this query sits under.
 */
export function useAccountPerformance(accountId: string, enabled: boolean) {
	return useQuery({
		queryKey: queryKeys.accounts.performance(accountId),
		queryFn: async () =>
			(await unwrap(api.accounts[":id"].performance.$get({ param: { id: accountId } }))).data,
		enabled,
	});
}
