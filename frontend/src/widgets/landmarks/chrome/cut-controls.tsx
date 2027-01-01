import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

import { decodeF32Base64 } from "../binary";
import type { EngineHandle } from "../engine";
import type { LandmarksModel } from "../use-landmarks-model";
import { usePointZExtent } from "../use-point-z-extent";
import { type Range, slideRange } from "../view/range";
import { useSetZRange } from "./depth-rail";
import { histogram, RangeField } from "./range-field";
import { chromeHitTextClass } from "./toolbar-chrome";

/**
 * The x and y ranges (the `volume_cut` trait), the buttons that set all three
 * ranges at once, and how cells are cut.
 */
export function CutControls({
  lm,
  engine,
  centroid,
  onCentroid,
}: {
  lm: LandmarksModel;
  engine: EngineHandle;
  centroid: boolean;
  onCentroid: (on: boolean) => void;
}) {
  const [extent] = useState(() => engine.getVolumeExtent());
  const z = usePointZExtent(lm.points_data);
  const setZ = useSetZRange(lm);
  // Cell centres along x and y; `points_data` packs them scaled to -1..1 over the bounds.
  const bins = useMemo(() => {
    if (!extent) return null;
    const raw = lm.points_data ? decodeF32Base64(lm.points_data) : new Float32Array();
    const along = (column: 0 | 1, [lo, hi]: number[]) =>
      raw.filter((_, i) => i % 4 === column).map((v) => lo! + ((v + 1) / 2) * (hi! - lo!));
    return { x: histogram(along(0, lm.x_bounds), extent.x), y: histogram(along(1, lm.y_bounds), extent.y) };
  }, [extent, lm.points_data, lm.x_bounds, lm.y_bounds]);
  if (!extent || !bins) return null;

  const cut = lm.volume_cut?.length === 6 ? lm.volume_cut : [...extent.x, ...extent.y, 0, 0];
  const range = (i: 0 | 1, full: Range): Range => [Math.max(full[0], cut[2 * i]!), Math.min(full[1], cut[2 * i + 1]!)];
  const setBox = (x: Range, y: Range) => lm.setVolumeCut([...x, ...y, cut[4]!, cut[5]!]);

  /** A cube half as wide as the view, on the view's centre and the middle of the z range. */
  const focusOnView = () => {
    const view = engine.getViewState();
    if (!view?.target) return;
    const { plotW, plotH } = engine.getPlotSurfaceSize();
    const side = Math.min(plotW, plotH) / 2 ** (view.zoom ?? 0) / 2;
    const around = (mid: number, full: Range) => slideRange([mid - side / 2, mid + side / 2], 0, full);
    setBox(around(view.target[0]!, extent.x), around(view.target[1]!, extent.y));
    if (z.hasZ) setZ(around((lm.z_band_lo_um + lm.z_band_hi_um) / 2, [z.lo, z.hi]));
  };
  const showAll = () => {
    setBox(extent.x, extent.y);
    if (z.hasZ) setZ([z.lo, z.hi]);
  };

  return (
    <div className="landmarks__cut-controls">
      {(["x", "y"] as const).map((axis, i) => (
        <RangeField
          key={axis}
          axis={axis}
          label={axis.toUpperCase()}
          value={range(i as 0 | 1, extent[axis])}
          extent={extent[axis]}
          bins={bins[axis]}
          onChange={(next) =>
            setBox(i === 0 ? next : range(0, extent.x), i === 1 ? next : range(1, extent.y))
          }
        />
      ))}
      <div className="flex gap-1">
        <Button type="button" variant="outline" size="sm" className={chromeHitTextClass} onClick={focusOnView}>
          Focused
        </Button>
        <Button type="button" variant="ghost" size="sm" className={chromeHitTextClass} onClick={showAll}>
          All
        </Button>
      </div>
      <div className="flex items-center justify-between gap-2" title="Show or hide whole cells by their centre">
        <Label htmlFor="landmarks-centroid">Centroid</Label>
        <Switch id="landmarks-centroid" checked={centroid} onCheckedChange={onCentroid} />
      </div>
    </div>
  );
}
