import { BoxIcon, SquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { EngineHandle } from "../engine";
import type { LandmarksModel } from "../use-landmarks-model";
import { usePointZExtent } from "../use-point-z-extent";
import { CutControls } from "./cut-controls";
import { DepthRail, useZBandInit } from "./depth-rail";
import { formatRange } from "./depth-rail-format";
import { chromeHitTextClass } from "./toolbar-chrome";
import { FullscreenButton, ZoomControls } from "./topbar";

/** Looking straight down, at the zoom's own tilt, and as low as the map allows. */
const VIEW_ANGLES = [
  { name: "Top", angle: { pitch: 0 } },
  { name: "Iso", angle: { orbit: 45 } },
  { name: "Side", angle: { pitch: 60 } },
] as const;

/**
 * The unified view's map controls. At rest they are the depth range and the 2D/3D
 * switch; depth opens on demand, and zoom shows while the pointer is over the widget.
 */
export function ViewControls({
  lm,
  engine,
  fullscreen,
  onToggleFullscreen,
}: {
  lm: LandmarksModel;
  engine: EngineHandle | null;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
}) {
  const { hasZ } = usePointZExtent(lm.points_data);
  useZBandInit(lm);
  const [open, setOpen] = useState(false);
  const [centroid, setCentroid] = useState(false);
  useEffect(() => engine?.setCentroidCut(centroid), [engine, centroid]);
  const [tilt, setTilt] = useState<"2d" | "3d" | null>(null);
  const [status, setStatus] = useState<ReturnType<EngineHandle["getVolumeStatus"]>>(null);
  const chip = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!engine) return;
    const read = () => {
      setTilt(engine.getViewTilt());
      setStatus(engine.getVolumeStatus());
    };
    read();
    return engine.subscribeViewState(read);
  }, [engine]);

  const range = formatRange(lm.z_band_lo_um, lm.z_band_hi_um);

  return (
    <TooltipProvider delay={80}>
      <div className="landmarks__map-card landmarks__view-rest">
        {hasZ ? (
          <Button
            ref={chip}
            type="button"
            variant="ghost"
            size="sm"
            className={chromeHitTextClass}
            data-testid="depth-chip"
            aria-label={`Depth ${range} and cuts`}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {range}
          </Button>
        ) : null}
        {tilt === "3d" ? (
          <div className="flex" role="group" aria-label="View angle (Shift-drag to spin)" title="Shift-drag to spin">
            {VIEW_ANGLES.map(({ name, angle }) => (
              <Button
                key={name}
                type="button"
                variant="ghost"
                size="sm"
                className={chromeHitTextClass}
                onClick={() => engine?.setViewAngle(angle)}
              >
                {name}
              </Button>
            ))}
          </div>
        ) : null}
        {tilt ? (
          <Button
            type="button"
            variant={tilt === "3d" ? "default" : "ghost"}
            size="sm"
            className={chromeHitTextClass}
            data-testid="tilt-toggle"
            aria-label={tilt === "3d" ? "Show flat map" : "Show 3D volume"}
            onClick={() => engine?.setViewTilt(tilt === "3d" ? "2d" : "3d")}
          >
            {tilt === "3d" ? <SquareIcon className="size-4" /> : <BoxIcon className="size-4" />}
            {tilt === "3d" ? "2D" : "3D"}
          </Button>
        ) : null}
      </div>
      {status ? (
        <div
          className={cn("landmarks__map-card landmarks__view-status text-xs", status.state === "error" && "text-destructive")}
          role="status"
        >
          {status.state === "loading" ? "Loading volume…" : status.message}
        </div>
      ) : null}
      {hasZ && open ? (
        <div
          className="landmarks__map-card landmarks__view-depth"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            setOpen(false);
            chip.current?.focus();
          }}
        >
          <DepthRail lm={lm} orientation="horizontal" />
          {engine ? <CutControls lm={lm} engine={engine} centroid={centroid} onCentroid={setCentroid} /> : null}
        </div>
      ) : null}
      <div
        className="landmarks__map-card landmarks__map-card--buttons landmarks__view-zoom"
        role="toolbar"
        aria-orientation="vertical"
        aria-label="View controls"
      >
        <ZoomControls
          onZoomIn={() => engine?.zoomBy(1)}
          onZoomOut={() => engine?.zoomBy(-1)}
          onReset={() => {
            engine?.setViewAngle();
            engine?.resetZoom();
          }}
        />
        <FullscreenButton fullscreen={fullscreen} onToggle={onToggleFullscreen} />
      </div>
    </TooltipProvider>
  );
}
