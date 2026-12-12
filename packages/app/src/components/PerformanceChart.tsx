import type { ChartConfig } from "@/components/ui/chart";
import type { PerformanceData } from "@/hooks/useAccountPerformance";
import type { TooltipContentProps, XAxisTickContentProps } from "recharts";

import { useTranslation } from "react-i18next";
import { Line, LineChart, XAxis, YAxis } from "recharts";

import { Money } from "@/components/Money";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { formatShortDate, formatTableDate } from "@/lib/balance-change";
import { balanceDomain, edgeDates } from "@/lib/chart-axis";
import { CHART_HEIGHTS } from "@/lib/chart-heights";

type Point = PerformanceData["points"][number];

/** One of the two dates under the chart, kept inside its edge. */
function EdgeTick({ x, y, payload, index }: XAxisTickContentProps) {
	return (
		<text
			x={x}
			y={y}
			dy="0.71em"
			textAnchor={index === 0 ? "start" : "end"}
			data-slot="axis-date"
			className="fill-muted-foreground"
		>
			{formatShortDate(String(payload.value))}
		</text>
	);
}

function PerformanceTooltip({
	active,
	label,
	byDate,
	currency,
	labels,
}: {
	active: TooltipContentProps["active"] | undefined;
	label: TooltipContentProps["label"] | undefined;
	byDate: ReadonlyMap<string, Point>;
	currency: string;
	labels: { value: string; invested: string };
}) {
	const point = typeof label === "string" ? byDate.get(label) : undefined;

	if (active !== true || point === undefined) {
		return null;
	}

	return (
		<div className="flex flex-col gap-1 rounded-lg border bg-background px-3 py-2 text-xs shadow-xl">
			<span className="text-muted-foreground">{formatTableDate(point.date)}</span>
			<span className="flex items-baseline justify-between gap-4">
				<span>{labels.value}</span>
				<Money amount={point.value} currency={currency} />
			</span>
			<span className="flex items-baseline justify-between gap-4">
				<span className="text-muted-foreground">{labels.invested}</span>
				<Money amount={point.invested} currency={currency} muted />
			</span>
		</div>
	);
}

/**
 * What the account was worth against what had been paid into it: the gap
 * between the two lines is the gain, and a flat second line says no money moved
 * while the first drifted.
 */
export function PerformanceChart({ data }: { data: PerformanceData }) {
	const { t } = useTranslation();
	const config = {
		value: { label: t("performance.chart.value"), color: "var(--accent-brand)" },
		invested: { label: t("performance.chart.invested"), color: "var(--muted-foreground)" },
	} satisfies ChartConfig;
	const byDate = new Map(data.points.map((point) => [point.date, point]));
	const domain = balanceDomain(
		data.points.flatMap((point) => [point.value, point.invested]),
		data.currency,
	);

	return (
		<ChartContainer
			config={config}
			className={`aspect-auto w-full ${CHART_HEIGHTS[256]}`}
			aria-label={t("performance.chart.label")}
		>
			<LineChart
				accessibilityLayer
				data={data.points}
				margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
			>
				<XAxis
					dataKey="date"
					ticks={edgeDates(data.points)}
					interval={0}
					tickLine={false}
					axisLine={false}
					tickMargin={8}
					tick={(props: XAxisTickContentProps) => <EdgeTick {...props} />}
				/>
				<YAxis domain={[...domain]} hide />
				{/* Two lines, no fill: the value would hide the capital under it. */}
				<Line
					dataKey="value"
					type="linear"
					stroke="var(--color-value)"
					strokeWidth={1.5}
					dot={false}
					isAnimationActive={false}
					activeDot={{ r: 4 }}
				/>
				<Line
					dataKey="invested"
					type="stepAfter"
					stroke="var(--color-invested)"
					strokeWidth={1.5}
					strokeDasharray="4 3"
					dot={false}
					isAnimationActive={false}
					activeDot={false}
				/>
				<ChartTooltip
					cursor={{ stroke: "var(--border)" }}
					isAnimationActive={false}
					content={({ active, label }) => (
						<PerformanceTooltip
							active={active}
							label={label}
							byDate={byDate}
							currency={data.currency}
							labels={{
								value: t("performance.chart.value"),
								invested: t("performance.chart.invested"),
							}}
						/>
					)}
				/>
			</LineChart>
		</ChartContainer>
	);
}
