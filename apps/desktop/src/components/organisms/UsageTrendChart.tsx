import { useState } from "react";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { UsageTrendTooltip } from "@/components/molecules/UsageTrendTooltip";
import { fmtCost, fmtTokens, totalTokens, type DayTrend } from "@/lib/usage";
import { costFor, tierChartColor } from "@/lib/modelPricing";

export type TrendMetric = "cost" | "tokens";

const CHART_HEIGHT = 140;
const VIEWBOX_UNITS = 100;
const BAR_GAP_FRACTION = 0.3;

function metricValue(day: DayTrend, metric: TrendMetric): number {
  return metric === "cost" ? day.totalCost : day.totalTokens;
}

function segmentValue(model: DayTrend["models"][number], metric: TrendMetric): number {
  if (metric === "tokens") return totalTokens(model.totals);
  return costFor(model.model, model.totals) ?? 0;
}

function weekdayLabel(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function UsageTrendChart({ days, metric, onMetricChange }: {
  days: DayTrend[];
  metric: TrendMetric;
  onMetricChange: (metric: TrendMetric) => void;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const maxValue = Math.max(1, ...days.map((d) => metricValue(d, metric)));
  const valueLabel = (day: DayTrend) => (metric === "cost" ? fmtCost(day.totalCost) : fmtTokens(day.totalTokens));
  const dataDescription = days.map((day) => `${weekdayLabel(day.date)}: ${valueLabel(day)}`).join("; ");
  const mean = days.length > 0 ? days.reduce((sum, d) => sum + metricValue(d, metric), 0) / days.length : 0;
  const meanY = VIEWBOX_UNITS - (mean / maxValue) * VIEWBOX_UNITS;
  const barSlot = VIEWBOX_UNITS / Math.max(1, days.length);
  const barWidth = barSlot * (1 - BAR_GAP_FRACTION);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">Daily trend</span>
        <SegmentedControl
          value={metric}
          options={["cost", "tokens"] as const}
          onChange={onMetricChange}
          labels={{ cost: "$", tokens: "Tokens" }}
        />
      </div>
      <div className="relative" style={{ height: CHART_HEIGHT }}>
        <svg
          role="img"
          aria-label={`Daily usage trend (${metric}), stacked by model tier. ${dataDescription}`}
          viewBox={`0 0 ${VIEWBOX_UNITS} ${VIEWBOX_UNITS}`}
          preserveAspectRatio="none"
          className="h-full w-full"
        >
          <line
            x1={0}
            x2={VIEWBOX_UNITS}
            y1={meanY}
            y2={meanY}
            stroke="var(--muted-foreground)"
            strokeDasharray="1.5 1.5"
            strokeWidth={0.4}
            vectorEffect="non-scaling-stroke"
          />
          {days.map((day, i) => {
            const x = i * barSlot + (barSlot - barWidth) / 2;
            let yCursor = VIEWBOX_UNITS;
            const isToday = i === days.length - 1;
            return (
              <g
                key={day.date}
                data-testid={`trend-bar-${day.date}`}
                onMouseEnter={() => setHoverIndex(i)}
                onMouseLeave={() => setHoverIndex((cur) => (cur === i ? null : cur))}
              >
                <rect x={x} y={0} width={barWidth} height={VIEWBOX_UNITS} fill="transparent" />
                {day.models.map((m) => {
                  const value = segmentValue(m, metric);
                  const h = (value / maxValue) * VIEWBOX_UNITS;
                  yCursor -= h;
                  return <rect key={m.model} x={x} y={yCursor} width={barWidth} height={h} fill={tierChartColor(m.model)} />;
                })}
                {isToday && (
                  <rect
                    x={x}
                    y={0}
                    width={barWidth}
                    height={VIEWBOX_UNITS}
                    fill="none"
                    stroke="var(--primary)"
                    strokeOpacity={0.45}
                    strokeWidth={0.6}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </g>
            );
          })}
        </svg>
        {hoverIndex !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2"
            style={{ left: `${((hoverIndex + 0.5) / Math.max(1, days.length)) * 100}%` }}
          >
            <UsageTrendTooltip day={days[hoverIndex]} />
          </div>
        )}
      </div>
      <table className="sr-only">
        <caption>Daily {metric} trend by date</caption>
        <thead>
          <tr><th scope="col">Date</th><th scope="col">Value</th></tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.date}><th scope="row">{`${day.date} (${weekdayLabel(day.date)})`}</th><td>{valueLabel(day)}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="relative h-4">
        {days.map((day, i) =>
          i % 7 === 0 ? (
            <span
              key={day.date}
              className="absolute -translate-x-1/2 font-mono text-xs text-subtle-foreground"
              style={{ left: `${((i + 0.5) / Math.max(1, days.length)) * 100}%` }}
            >
              {weekdayLabel(day.date)}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}
