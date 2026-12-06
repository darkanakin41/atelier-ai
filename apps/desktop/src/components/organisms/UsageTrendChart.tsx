import { useState } from "react";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { UsageTrendTooltip } from "@/components/molecules/UsageTrendTooltip";
import { chartScale, fmtCost, fmtTokens, totalTokens, type DayTrend } from "@/lib/usage";
import { costFor, tierFor, modelLabel } from "@/lib/modelPricing";

export type TrendMetric = "cost" | "tokens";

const CHART_HEIGHT = 140;
const VIEWBOX_UNITS = 100;
const BAR_GAP_FRACTION = 0.3;
const TICK_COUNT = 4;

// The Usage view's own series colours. --chart-1…5 are the intended tokens
// (owned by the token stream); the fallbacks keep this readable until they
// land, without editing index.css from here.
const SERIES_COLORS = [
  "var(--chart-1, var(--violet))",
  "var(--chart-2, var(--sky))",
  "var(--chart-3, var(--pulse))",
  "var(--chart-4, var(--flame))",
  "var(--chart-5, var(--signal-amber))",
];

function seriesColor(model: string, index: number): string {
  const tier = tierFor(model);
  const offset = tier === "opus" ? 0 : tier === "sonnet" ? 1 : tier === "haiku" ? 2 : index;
  return SERIES_COLORS[offset % SERIES_COLORS.length];
}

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

function tickLabel(value: number, metric: TrendMetric): string {
  return metric === "cost" ? fmtCost(value) : fmtTokens(Math.round(value));
}

export function UsageTrendChart({ days, metric, onMetricChange }: {
  days: DayTrend[];
  metric: TrendMetric;
  onMetricChange: (metric: TrendMetric) => void;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const maxValue = Math.max(1, ...days.map((d) => metricValue(d, metric)));
  const scale = chartScale(maxValue, TICK_COUNT);
  const valueLabel = (day: DayTrend) => (metric === "cost" ? fmtCost(day.totalCost) : fmtTokens(day.totalTokens));
  const dataDescription = days.map((day) => `${weekdayLabel(day.date)}: ${valueLabel(day)}`).join("; ");
  const mean = days.length > 0 ? days.reduce((sum, d) => sum + metricValue(d, metric), 0) / days.length : 0;
  const meanY = VIEWBOX_UNITS - (mean / scale.max) * VIEWBOX_UNITS;
  const barSlot = VIEWBOX_UNITS / Math.max(1, days.length);
  const barWidth = barSlot * (1 - BAR_GAP_FRACTION);

  const models = [...new Set(days.flatMap((d) => d.models.map((m) => m.model)))].sort();
  const colorFor = new Map(models.map((model, i) => [model, seriesColor(model, i)]));

  const selectedIndex = hoverIndex ?? days.length - 1;
  const selected = days[selectedIndex];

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
      <div className="flex gap-2" style={{ height: CHART_HEIGHT }}>
        <div className="relative w-10 shrink-0" data-testid="trend-y-axis">
          {scale.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2 font-mono text-xs tabular-nums text-subtle-foreground"
              style={{ bottom: `${(tick / scale.max) * 100}%` }}
            >
              {tickLabel(tick, metric)}
            </span>
          ))}
        </div>
        <div className="relative flex-1">
          <svg
            role="img"
            aria-label={`Daily usage trend (${metric}), stacked by model tier on a scale of 0 to ${tickLabel(scale.max, metric)}. ${dataDescription}`}
            viewBox={`0 0 ${VIEWBOX_UNITS} ${VIEWBOX_UNITS}`}
            preserveAspectRatio="none"
            className="h-full w-full"
          >
            {scale.ticks.map((tick) => {
              const y = VIEWBOX_UNITS - (tick / scale.max) * VIEWBOX_UNITS;
              return (
                <line
                  key={tick}
                  x1={0}
                  x2={VIEWBOX_UNITS}
                  y1={y}
                  y2={y}
                  stroke="var(--border)"
                  strokeWidth={0.4}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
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
                    const h = (value / scale.max) * VIEWBOX_UNITS;
                    yCursor -= h;
                    return (
                      <rect
                        key={m.model}
                        x={x}
                        y={yCursor}
                        width={barWidth}
                        height={h}
                        fill={colorFor.get(m.model) ?? SERIES_COLORS[0]}
                      />
                    );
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
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-center gap-3" data-testid="trend-legend">
          {models.map((model) => (
            <span key={model} className="flex items-center gap-1 font-mono text-xs text-subtle-foreground">
              <span className="size-2 rounded-sm" style={{ backgroundColor: colorFor.get(model) }} aria-hidden="true" />
              {modelLabel(model)}
            </span>
          ))}
          <span className="flex items-center gap-1 font-mono text-xs text-subtle-foreground">
            <span className="h-0 w-3 border-t border-dashed border-muted-foreground" aria-hidden="true" />
            Mean
          </span>
        </div>
        {selected && (
          <span className="font-mono text-xs tabular-nums text-muted-foreground" data-testid="trend-selected-value">
            {weekdayLabel(selected.date)} · {valueLabel(selected)}
          </span>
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
      <div className="relative ml-12 h-4">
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
