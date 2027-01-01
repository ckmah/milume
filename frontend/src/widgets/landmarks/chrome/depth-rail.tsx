import { useCallback, useEffect, useMemo } from "react";

import { decodeF32Base64 } from "../binary";
import type { LandmarksModel } from "../use-landmarks-model";
import { usePointZExtent } from "../use-point-z-extent";
import { MIN_RANGE_UM, type Range, slideRange } from "../view/range";
import { histogram, RangeField } from "./range-field";

/** Give a fresh widget a thin band around the middle of the stack. */
export function useZBandInit(lm: LandmarksModel) {
  const { hasZ, lo: extLo, hi: extHi } = usePointZExtent(lm.points_data);
  const bandLo = lm.z_band_lo_um;
  const bandHi = lm.z_band_hi_um;
  useEffect(() => {
    if (!hasZ) return;
    if (bandHi > bandLo && Number.isFinite(bandLo) && Number.isFinite(bandHi)) return;
    const mid = Math.round((extLo + extHi) / 2);
    const [lo, hi] = slideRange([mid - MIN_RANGE_UM, mid + MIN_RANGE_UM], 0, [extLo, extHi]);
    lm.setZBand({ lo, hi, focus: mid });
  }, [hasZ, extLo, extHi, bandLo, bandHi, lm]);
}

/** The z range writer: the focus depth is always the middle of the band. */
export function useSetZRange(lm: LandmarksModel) {
  return useCallback(([lo, hi]: Range) => lm.setZBand({ lo, hi, focus: (lo + hi) / 2 }), [lm]);
}

export function DepthRail({
  lm,
  orientation = "vertical",
}: {
  lm: LandmarksModel;
  orientation?: "vertical" | "horizontal";
}) {
  const horizontal = orientation === "horizontal";
  const { hasZ, lo: extLo, hi: extHi } = usePointZExtent(lm.points_data);
  useZBandInit(lm);
  const setRange = useSetZRange(lm);

  const bins = useMemo(() => {
    const raw = lm.points_data ? decodeF32Base64(lm.points_data) : new Float32Array();
    return histogram(raw.filter((_, i) => i % 4 === 3), [extLo, extHi]);
  }, [lm.points_data, extLo, extHi]);

  if (!hasZ) return null;

  return (
    <div
      className={
        horizontal
          ? "landmarks-depth-rail landmarks-depth-rail--horizontal pointer-events-auto flex flex-col gap-2"
          : "landmarks-depth-rail pointer-events-auto flex h-full min-h-40 flex-col gap-2"
      }
      data-testid="depth-rail"
      role="group"
      aria-label="Focus depth"
    >
      <RangeField
        axis="z"
        label={horizontal ? "Z" : undefined}
        value={[lm.z_band_lo_um, lm.z_band_hi_um]}
        extent={[extLo, extHi]}
        bins={bins}
        onChange={setRange}
        vertical={!horizontal}
        histogramTestId="depth-histogram"
      />
    </div>
  );
}
