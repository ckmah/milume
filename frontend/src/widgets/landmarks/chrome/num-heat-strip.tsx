import { cn } from "@/lib/utils";

import { formatLegendValue } from "../helpers";
import { type NumericHeatStripData } from "./info-stats";
import { ColorRamp } from "./color-ramp";
import { CHART_CAPTION } from "./sections";

/** Numeric obs legend: value ticks and one ColorRamp bar. */
export function NumHeatStrip({
  data,
  palette,
  title,
  className,
}: {
  data: NumericHeatStripData;
  palette: string[];
  title?: string;
  className?: string;
}) {
  const maxTick = data.capped
    ? `≥${formatLegendValue(data.scaleMax)}`
    : formatLegendValue(data.hi);

  return (
    <div
      className={cn("flex w-full min-w-0 flex-col gap-1.5", className)}
      data-testid="num-heat-strip"
    >
      {title ? (
        <p
          className="m-0 truncate text-xs font-medium text-foreground"
          data-legend-tick=""
          data-testid="num-heat-title"
          title={title}
        >
          {title}
        </p>
      ) : null}
      <ColorRamp
        colors={palette}
        label={`${title || "Numeric column"} scale`}
      />
      <div
        className={cn(
          "flex items-center gap-2",
          data.diverging ? "" : "justify-between",
        )}
        data-testid="num-heat-value-axis"
      >
        <span className={cn(CHART_CAPTION, "shrink-0")}>value</span>
        {data.diverging ? (
          <div className="flex min-w-0 flex-1 items-center justify-between gap-1">
            <span
              className={cn(CHART_CAPTION, "tabular-nums")}
              data-legend-tick=""
              data-testid="num-heat-lo"
            >
              {formatLegendValue(data.lo)}
            </span>
            <span
              className={cn(CHART_CAPTION, "tabular-nums text-foreground")}
              data-legend-tick=""
              data-testid="num-heat-zero"
            >
              {formatLegendValue(0)}
            </span>
            <span
              className={cn(CHART_CAPTION, "tabular-nums")}
              data-legend-tick=""
              data-testid="num-heat-max"
            >
              {maxTick}
            </span>
          </div>
        ) : (
          <>
            <span
              className={cn(CHART_CAPTION, "tabular-nums")}
              data-legend-tick=""
              data-testid="num-heat-lo"
            >
              {formatLegendValue(data.lo)}
            </span>
            <span
              className={cn(CHART_CAPTION, "tabular-nums")}
              data-legend-tick=""
              data-testid="num-heat-max"
            >
              {maxTick}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

export { INFO_HEAT_BINS } from "./info-stats";
