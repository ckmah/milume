import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { GEOMETRY_MODE_IDS, LANDMARK_MODE_IDS, MODE_LABELS } from "../helpers";
import type { LandmarksModel } from "../use-landmarks-model";
import { SliderField } from "./slider-field";
import { TOOLBAR_CAPTION, TOOLBAR_CLASS } from "./toolbar-chrome";

/** Probe's radius range, µm. */
const PROBE_MIN_UM = 5;
const PROBE_MAX_UM = 100;

/**
 * Whether the active tool has options of its own. Select, Move, Inspect and Node
 * leave the top bar to the selected object.
 */
export function toolHasOptions(lm: LandmarksModel) {
  return (
    lm.mode === "probe" ||
    GEOMETRY_MODE_IDS.includes(lm.mode) ||
    LANDMARK_MODE_IDS.includes(lm.mode) ||
    (lm.mode === "node" && lm.selected_kind !== "landmark")
  );
}

export function ToolBar({ lm }: { lm: LandmarksModel }) {
  const { mode } = lm;
  const area = GEOMETRY_MODE_IDS.includes(mode);
  const family = area ? GEOMETRY_MODE_IDS : LANDMARK_MODE_IDS.includes(mode) ? LANDMARK_MODE_IDS : null;
  const title = area ? "Select area" : family ? "Draw" : (MODE_LABELS[mode] ?? mode);
  // Same fallback as the engine's probe disk: 3 bins, else 24 µm.
  const radius = lm.raster_window_radius || lm.raster_bin_size * 3 || 24;
  return (
    <div
      className={`${TOOLBAR_CLASS} landmarks-toolbar--tool`}
      role="group"
      aria-label={`${title} options`}
      data-testid="tool-bar"
    >
      <span className={TOOLBAR_CAPTION}>{title}</span>
      {family ? (
        <ToggleGroup
          size="sm"
          spacing={1}
          value={[mode]}
          onValueChange={(next) => {
            if (next[0]) lm.setMode(next[0]);
          }}
        >
          {family.map((id) => (
            <ToggleGroupItem key={id} value={id} className="landmarks-hit landmarks-hit--text">
              {id === "lasso" ? "Freehand" : MODE_LABELS[id]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      {mode === "probe" ? (
        <div className="landmarks-toolbar__field">
          <SliderField
            label="Radius"
            testId="probe-radius"
            value={Math.round(Math.min(radius, PROBE_MAX_UM))}
            min={PROBE_MIN_UM}
            max={PROBE_MAX_UM}
            step={1}
            onValueChange={(v) => {
              if (typeof v === "number") lm.setRasterWindowRadius(v);
            }}
            formatValue={(v) => `${v} µm`}
            ariaLabel="Probe radius"
          />
        </div>
      ) : null}
      {mode === "node" ? <span className={TOOLBAR_CAPTION}>Select a landmark to edit its points</span> : null}
    </div>
  );
}
