import type { ComponentProps } from "react";

import { Suspense, lazy } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { CHART_HEIGHTS, DEFAULT_CHART_HEIGHT } from "@/lib/chart-heights";

// Recharts weighs more than the rest of a page, as `LazyBalanceChart` says;
// only an investment account's performance tab draws this chart.
const PerformanceChart = lazy(async () => ({
	default: (await import("@/components/PerformanceChart")).PerformanceChart,
}));

/** `PerformanceChart`, behind a placeholder of its own height while it loads. */
export function LazyPerformanceChart(props: ComponentProps<typeof PerformanceChart>) {
	return (
		<Suspense
			fallback={
				<Skeleton className={`${CHART_HEIGHTS[DEFAULT_CHART_HEIGHT]} w-full`} aria-hidden="true" />
			}
		>
			<PerformanceChart {...props} />
		</Suspense>
	);
}
