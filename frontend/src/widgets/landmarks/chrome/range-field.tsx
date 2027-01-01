import { useLayoutEffect, useRef, useState } from "react";

import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

import { type Range, resizeRange, slideRange } from "../view/range";
import { formatRange } from "./depth-rail-format";

const HIST_BINS = 32;
/** Half a slider thumb: the histogram and the grab area line up with the thumb centres. */
const INSET_PX = 4;
/** The middle of a range stays this wide to grab, however narrow the range. */
const GRAB_PX = 10;
/** Shift+Up/Down slides the range this far (µm). */
const KEY_SLIDE_UM = 5;

export function histogram(values: Float32Array, [min, max]: Range): number[] {
  const bins = Array.from({ length: HIST_BINS }, () => 0);
  const span = max - min || 1;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    bins[Math.floor(Math.max(0, Math.min(0.999, (v - min) / span)) * HIST_BINS)]! += 1;
  }
  return bins;
}

function HistogramStrip({
  bins,
  from,
  to,
  vertical,
  testId,
}: {
  bins: number[];
  /** The range's ends as fractions of the extent. */
  from: number;
  to: number;
  vertical: boolean;
  testId: string;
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
    ctx.fillStyle = "rgba(127,127,127,0.18)";
    if (vertical) ctx.fillRect(0, h - to * h, w, Math.max(1, (to - from) * h));
    else ctx.fillRect(from * w, 0, Math.max(1, (to - from) * w), h);
    bins.forEach((count, i) => {
      const part = count / peak;
      const mid = (i + 0.5) / bins.length;
      ctx.fillStyle = mid >= from && mid <= to ? "rgba(127,127,127,0.9)" : "rgba(127,127,127,0.3)";
      if (vertical) ctx.fillRect(0, h - ((i + 1) / bins.length) * h, part * w, Math.max(1, h / bins.length - 1));
      else ctx.fillRect((i / bins.length) * w, h - part * h, Math.max(1, w / bins.length - 1), part * h);
    });
  }, [bins, from, to, vertical]);
  return (
    <canvas
      ref={canvasRef}
      className="landmarks-depth-rail__hist landmarks-range__hist"
      aria-hidden
      data-testid={testId}
    />
  );
}

/** Stock Slider names the group; name each thumb and send its keys to the input inside it. */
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

/**
 * One axis: its range in words over a histogram of cells that is also the
 * two-thumb slider. A thumb resizes; dragging between them slides the range whole.
 */
export function RangeField({
  axis,
  value,
  extent,
  bins,
  onChange,
  vertical = false,
  label,
  histogramTestId = `range-histogram-${axis}`,
}: {
  axis: "x" | "y" | "z";
  value: Range;
  extent: Range;
  bins: number[];
  onChange: (next: Range) => void;
  vertical?: boolean;
  label?: string;
  histogramTestId?: string;
}) {
  const [min, max] = extent;
  const [lo, hi] = value;
  const [dragging, setDragging] = useState(false);
  const slide = useRef<{ at: number; from: Range } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const from = (lo - min) / (max - min || 1);
  const to = (hi - min) / (max - min || 1);

  useLayoutEffect(() => {
    if (host.current) {
      nameSliderThumbs(host.current, [`Lower ${axis} bound`, `Upper ${axis} bound`], [`${Math.round(lo)} µm`, `${Math.round(hi)} µm`]);
    }
  });

  /** The part of the track the thumb centres travel, as a CSS length. */
  const along = (fraction: number) => `(100% - ${2 * INSET_PX}px) * ${fraction}`;
  const size = `max(calc(${along(to - from)}), ${GRAB_PX}px)`;
  const start = `calc(${INSET_PX}px + ${along((from + to) / 2)} - ${size} / 2)`;

  return (
    <div className={cn("flex flex-col gap-1", vertical && "min-h-0 flex-1")}>
      <div className={cn("landmarks-depth-rail__readout", dragging && "landmarks-depth-rail__readout--dragging")}>
        {label ? <span className="landmarks-depth-rail__readout-muted">{label}</span> : null}
        <span className="landmarks-depth-rail__readout-main">{formatRange(lo, hi)}</span>
      </div>
      <div
        ref={host}
        className={cn("landmarks-range", vertical && "landmarks-range--vertical")}
        onPointerDown={() => setDragging(true)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onKeyDownCapture={(e) => {
          if (!e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          e.stopPropagation();
          onChange(slideRange(value, e.key === "ArrowUp" ? KEY_SLIDE_UM : -KEY_SLIDE_UM, extent));
        }}
      >
        <HistogramStrip bins={bins} from={from} to={to} vertical={vertical} testId={histogramTestId} />
        <Slider
          orientation={vertical ? "vertical" : "horizontal"}
          aria-label={`${axis.toUpperCase()} range`}
          min={min}
          max={max}
          step={1}
          value={[lo, hi]}
          thumbCollisionBehavior="none"
          onValueChange={(next, details) => {
            const end = details.activeThumbIndex === 1 ? 1 : 0;
            const moved = typeof next === "number" ? next : next[end]!;
            onChange(resizeRange(value, end, moved, extent));
          }}
        />
        <div
          className="landmarks-range__grab"
          style={vertical ? { bottom: start, height: size } : { left: start, width: size }}
          aria-hidden
          data-testid={`range-grab-${axis}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            slide.current = { at: vertical ? -e.clientY : e.clientX, from: value };
          }}
          onPointerMove={(e) => {
            const grab = slide.current;
            const box = host.current?.getBoundingClientRect();
            if (!grab || !box) return;
            const length = (vertical ? box.height : box.width) - 2 * INSET_PX;
            const delta = (((vertical ? -e.clientY : e.clientX) - grab.at) / length) * (max - min);
            onChange(slideRange(grab.from, Math.round(delta), extent));
          }}
          onLostPointerCapture={() => {
            slide.current = null;
          }}
        />
      </div>
    </div>
  );
}
