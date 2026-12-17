import { cn } from "@/lib/utils";

import { formatLegendValue } from "../helpers";
import type { LandmarksModel } from "../use-landmarks-model";
import { ColorRamp } from "./color-ramp";

export function isObsNumericColor(lm: LandmarksModel): boolean {
  return lm.color_mode === "obs";
}

/** Sequential obs ramp: title, value ticks, and one ColorRamp bar. */
export function ObsRampLegend({
  lm,
  className,
}: {
  lm: LandmarksModel;
  className?: string;
}) {
  if (!isObsNumericColor(lm)) return null;
  const palette = lm.point_palette || [];
  if (!palette.length) return null;

  const title = lm.legend_title || "";
  const vmin = lm.color_vmin;
  const vmax = lm.color_vmax;

  return (
    <div
      className={cn("flex max-w-full flex-col items-end gap-0.5", className)}
      data-testid="obs-ramp-legend"
    >
      {title ? (
        <p className="m-0 max-w-full truncate text-xs font-semibold text-foreground">
          {title}
        </p>
      ) : null}
      <div className="flex w-full items-center gap-1.5">
        <span className="tabular-nums text-muted-foreground" data-testid="obs-ramp-vmin">
          {formatLegendValue(vmin)}
        </span>
        <ColorRamp
          colors={palette}
          label={`${title || "Observation"} scale`}
          className="min-w-0 flex-1"
        />
        <span className="tabular-nums text-muted-foreground" data-testid="obs-ramp-vmax">
          {formatLegendValue(vmax)}
        </span>
      </div>
    </div>
  );
}
