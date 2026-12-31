import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

import { decodeF32Base64 } from "../binary";
import { formatLegendValue } from "../helpers";
import type { LandmarksModel } from "../use-landmarks-model";
import { usePointZExtent } from "../use-point-z-extent";
import { formatRangeLine } from "./depth-rail-format";

const MIN_BAND_UM = 5;
const HIST_BINS = 32;

function clampBand(lo: number, hi: number, extentLo: number, extentHi: number): [number, number] {
  let a = Math.max(extentLo, Math.min(lo, extentHi));
  let b = Math.max(extentLo, Math.min(hi, extentHi));
  if (b - a < MIN_BAND_UM) {
    const mid = (a + b) / 2;
    a = Math.max(extentLo, mid - MIN_BAND_UM / 2);
    b = Math.min(extentHi, mid + MIN_BAND_UM / 2);
  }
  if (a > b) [a, b] = [b, a];
  return [a, b];
}

function asNumbers(value: number | readonly number[]): number[] {
  return typeof value === "number" ? [value] : [...value];
}

function nameSliderThumbs(host: HTMLElement, labels: string[], valueText: string[]) {
  const thumbs = host.querySelectorAll<HTMLElement>('[data-slot="slider-thumb"]');
  thumbs.forEach((thumb, index) => {
    const label = labels[index];
    const input = thumb.querySelector("input");
    if (!label || !input) return;
    thumb.setAttribute("role", "slider");
    thumb.tabIndex = 0;
    thumb.setAttribute("aria-label", label);
    for (const name of ["aria-valuenow", "aria-valuemin", "aria-valuemax", "aria-orientation"] as const) {
      const value = input.getAttribute(name);
      if (value != null) thumb.setAttribute(name, value);
    }
    const text = valueText[index];
    if (text) thumb.setAttribute("aria-valuetext", text);
    input.setAttribute("aria-hidden", "true");
    input.removeAttribute("aria-label");
    if (thumb.dataset.rangeKeys === "1") return;
    thumb.dataset.rangeKeys = "1";
    thumb.addEventListener("focus", () => {
      input.focus({ preventScroll: true });
    });
    thumb.addEventListener("keydown", (event) => {
      if (event.target !== thumb || event.altKey || event.metaKey || event.ctrlKey) return;
      input.focus({ preventScroll: true });
      const forwarded = new KeyboardEvent("keydown", {
        key: event.key,
        code: event.code,
        bubbles: true,
        cancelable: true,
        shiftKey: event.shiftKey,
      });
      input.dispatchEvent(forwarded);
      if (forwarded.defaultPrevented) event.preventDefault();
    });
  });
}

function zHistogram(pointsB64: string, lo: number, hi: number): number[] {
  const bins = Array.from({ length: HIST_BINS }, () => 0);
  if (!pointsB64) return bins;
  const raw = decodeF32Base64(pointsB64);
  const n = Math.floor(raw.length / 4);
  const span = hi - lo || 1;
  for (let i = 0; i < n; i++) {
    const z = raw[i * 4 + 3];
    if (!Number.isFinite(z)) continue;
    const t = Math.max(0, Math.min(0.999, (z - lo) / span));
    bins[Math.floor(t * HIST_BINS)]! += 1;
  }
  return bins;
}

function HistogramStrip({
  bins,
  bandLo,
  bandHi,
  extLo,
  extHi,
  horizontal,
}: {
  horizontal: boolean;
  bins: number[];
  bandLo: number;
  bandHi: number;
  extLo: number;
  extHi: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w < 2 || h < 2) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const peak = Math.max(1, ...bins);
    const span = extHi - extLo || 1;
    const bandTop = h - ((bandHi - extLo) / span) * h;
    const bandBot = h - ((bandLo - extLo) / span) * h;
    ctx.fillStyle = "rgba(127,127,127,0.35)";
    if (horizontal) {
      bins.forEach((count, i) => {
        const barH = (count / peak) * h;
        ctx.fillRect((i / bins.length) * w, h - barH, Math.max(1, w / bins.length), barH);
      });
      ctx.fillStyle = "rgba(127,127,127,0.45)";
      ctx.fillRect(((bandLo - extLo) / span) * w, 0, Math.max(1, ((bandHi - bandLo) / span) * w), h);
      return;
    }
    bins.forEach((count, i) => {
      const y1 = h - ((i + 1) / bins.length) * h;
      const y0 = h - (i / bins.length) * h;
      const barW = (count / peak) * w;
      ctx.fillRect(0, y1, barW, Math.max(1, y0 - y1));
    });
    ctx.fillStyle = "rgba(127,127,127,0.45)";
    ctx.fillRect(0, bandTop, w, Math.max(1, bandBot - bandTop));
  }, [bandHi, bandLo, bins, extHi, extLo, horizontal]);
  return (
    <canvas
      ref={canvasRef}
      className={horizontal ? "landmarks-depth-rail__hist h-4 w-full" : "landmarks-depth-rail__hist h-full w-3"}
      aria-hidden
      data-testid="depth-histogram"
    />
  );
}

/** Give a fresh widget a thin band around the middle of the stack. */
export function useZBandInit(lm: LandmarksModel) {
  const { hasZ, lo: extLo, hi: extHi } = usePointZExtent(lm.points_data);
  const bandLo = lm.z_band_lo_um;
  const bandHi = lm.z_band_hi_um;
  useEffect(() => {
    if (!hasZ) return;
    if (bandHi > bandLo && Number.isFinite(bandLo) && Number.isFinite(bandHi)) return;
    const midUm = Math.round((extLo + extHi) / 2);
    const [lo, hi] = clampBand(midUm - 5, midUm + 5, extLo, extHi);
    lm.setZBand({ lo, hi, focus: midUm });
  }, [hasZ, extLo, extHi, bandLo, bandHi, lm]);
}

export function DepthRail({ lm, orientation = "vertical" }: { lm: LandmarksModel; orientation?: "vertical" | "horizontal" }) {
  const horizontal = orientation === "horizontal";
  const { hasZ, lo: extLo, hi: extHi } = usePointZExtent(lm.points_data);
  useZBandInit(lm);
  const rangeHost = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const bandLo = lm.z_band_lo_um;
  const bandHi = lm.z_band_hi_um;
  const focus = lm.z_focus_um;

  const pushBand = useCallback(
    (next: { lo?: number; hi?: number; focus?: number; moveBand?: boolean }) => {
      let lo = next.lo ?? bandLo;
      let hi = next.hi ?? bandHi;
      let f = next.focus ?? focus;
      if (next.moveBand && next.focus != null) {
        const w = bandHi - bandLo;
        f = next.focus;
        lo = f - w / 2;
        hi = f + w / 2;
      }
      [lo, hi] = clampBand(lo, hi, extLo, extHi);
      if (next.moveBand) f = (lo + hi) / 2;
      lm.setZBand({ focus: f, lo, hi });
    },
    [bandHi, bandLo, extHi, extLo, focus, lm],
  );

  const bins = useMemo(
    () => zHistogram(lm.points_data || "", extLo, extHi),
    [lm.points_data, extLo, extHi],
  );

  useLayoutEffect(() => {
    const range = rangeHost.current;
    if (range) {
      nameSliderThumbs(
        range,
        ["Lower z bound", "Upper z bound"],
        [`${formatLegendValue(bandLo)} µm`, `${formatLegendValue(bandHi)} µm`],
      );
    }
  });

  if (!hasZ) return null;

  const readout = formatRangeLine(focus, bandLo, bandHi);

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
      <div
        className={
          dragging
            ? "landmarks-depth-rail__readout landmarks-depth-rail__readout--dragging"
            : "landmarks-depth-rail__readout"
        }
      >
        <div className="landmarks-depth-rail__readout-main">{readout.main}</div>
        <div className="landmarks-depth-rail__readout-sub landmarks-depth-rail__readout-muted">
          {readout.subLo}–{readout.subHi} µm
        </div>
      </div>
      <div className={horizontal ? "flex flex-col gap-1" : "flex min-h-0 flex-1 items-stretch gap-1"}>
        <HistogramStrip horizontal={horizontal} bins={bins} bandLo={bandLo} bandHi={bandHi} extLo={extLo} extHi={extHi} />
        <div
          ref={rangeHost}
          className={horizontal ? "flex w-full" : "flex h-full min-h-40"}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onKeyDownCapture={(e) => {
            if (!e.shiftKey) return;
            let delta = 0;
            if (e.key === "ArrowUp") delta = 5;
            else if (e.key === "ArrowDown") delta = -5;
            else return;
            e.preventDefault();
            e.stopPropagation();
            pushBand({ focus: focus + delta, moveBand: true });
          }}
        >
          <Slider
            orientation={orientation}
            aria-label="Depth band"
            min={extLo}
            max={extHi}
            step={1}
            value={[bandLo, bandHi]}
            onValueChange={(next) => {
              const nums = asNumbers(next);
              let lo = nums[0] ?? bandLo;
              let hi = nums[1] ?? bandHi;
              [lo, hi] = clampBand(lo, hi, extLo, extHi);
              pushBand({ lo, hi, focus: (lo + hi) / 2 });
            }}
          />
        </div>
      </div>
      <Label className="sr-only">Focus depth</Label>
    </div>
  );
}
