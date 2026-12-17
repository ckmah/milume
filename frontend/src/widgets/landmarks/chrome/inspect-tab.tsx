import { useLayoutEffect, useRef, useState } from "react";
import { Toolbar } from "@base-ui/react/toolbar";
import {
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  BoxIcon,
  ChevronDownIcon,
  HandIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import type { Range, ViewPreset } from "@/widgets/volume-cube/CubeControls";
import { PALETTES, type PaletteName, paletteLut } from "@/widgets/volume-cube/palettes";
import type { CubeCut } from "@/widgets/volume-cube/VolumeCube";

import type { CubeSettings, CubeSettingsPatch } from "../use-cube-settings";
import type { AdjustSection as Section } from "../use-inspect-cube";
import { ChromeLoadIndicator } from "./load-indicator";
import { formatSliderReadout } from "./slider-readout";

const GAMMA_LOG2 = 2.32;

export type InspectLoad =
  | { readonly state: "refining" }
  | { readonly state: "ready" }
  | { readonly state: "error"; readonly message: string };

export function toInspectLoad(load: InspectLoad["state"], loadError: string): InspectLoad {
  if (load === "error") return { state: "error", message: loadError };
  if (load === "refining") return { state: "refining" };
  return { state: "ready" };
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

function gradientCss(name: PaletteName): string {
  const { data } = paletteLut(name);
  const stops = Array.from({ length: 9 }, (_, i) => {
    const k = Math.round((i / 8) * 255) * 4;
    return `rgb(${data[k]} ${data[k + 1]} ${data[k + 2]})`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

function PaletteSwatch({ name }: { name: PaletteName }) {
  return (
    <span
      aria-hidden
      className="landmarks-palette-ramp shrink-0"
      style={{ backgroundImage: gradientCss(name) }}
    />
  );
}

function ScalarSlider({
  label,
  min,
  max,
  step,
  value,
  onValueChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onValueChange: (value: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const readout = formatSliderReadout(value, step);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host) nameSliderThumbs(host, [label], [readout]);
  });
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        <span className="text-muted-foreground text-xs tabular-nums">{readout}</span>
      </div>
      <div ref={hostRef}>
        <Slider
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={[value]}
          onValueChange={(next) => onValueChange(asNumbers(next)[0] ?? value)}
        />
      </div>
    </div>
  );
}

function RangeSlider({
  label,
  unit,
  min,
  max,
  step,
  value,
  offset = 0,
  onLive,
  onCommit,
}: {
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  value: Range;
  offset?: number;
  onLive: (v: Range) => void;
  onCommit: (v: Range) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const lo = formatSliderReadout(value[0] - offset, step);
  const hi = formatSliderReadout(value[1] - offset, step);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    nameSliderThumbs(
      host,
      [`${label}, minimum`, `${label}, maximum`],
      [`${lo}${unit ? ` ${unit}` : ""}`, `${hi}${unit ? ` ${unit}` : ""}`],
    );
  });
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        <span className="text-muted-foreground text-xs tabular-nums">
          {lo}–{hi}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>
      <div ref={hostRef}>
        <Slider
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onValueChange={(next) => {
            const nums = asNumbers(next);
            onLive([nums[0] ?? value[0], nums[1] ?? value[1]]);
          }}
          onValueCommitted={(next) => {
            const nums = asNumbers(next);
            onCommit([nums[0] ?? value[0], nums[1] ?? value[1]]);
          }}
        />
      </div>
    </div>
  );
}

function StatusChip({ load }: { load: InspectLoad }) {
  return (
    <span
      data-testid="inspect-status"
      data-state={load.state}
      role="status"
      className={cn(load.state === "ready" && "sr-only")}
      title={load.state === "error" ? load.message : undefined}
    >
      {load.state === "refining" ? "Refining" : load.state === "error" ? load.message : null}
    </span>
  );
}

export function InspectTab({
  settings,
  patch,
  labelsAvailable,
  cut,
  cutRanges,
  onCutLive,
  onCutCommit,
  onContrastCommit,
  onReset,
  open,
  sizeUm,
  load,
  saved,
  canSave,
  onExit,
  onSave,
}: {
  settings: CubeSettings;
  patch: (p: CubeSettingsPatch) => void;
  labelsAvailable: boolean;
  cut: CubeCut;
  cutRanges: { x: Range; y: Range; z: Range } | null;
  onCutLive: (cut: CubeCut) => void;
  onCutCommit: (cut: CubeCut) => void;
  onContrastCommit: (limits: Range) => void;
  onReset: (section: Section | "all") => void;
  open: boolean;
  sizeUm: number;
  load: InspectLoad;
  saved: boolean;
  canSave: boolean;
  onExit: () => void;
  onSave: () => void;
}) {
  const [heldContrastMax, setHeldContrastMax] = useState<number | null>(null);
  const { bounds, render } = settings;
  const contrastMax =
    heldContrastMax ?? bounds?.contrastMax ?? Math.max(255, Math.ceil(settings.contrast[1] * 4));
  const gammaLog2 = Math.log2(render.imageGamma);

  const withAxis = (axis: 0 | 1 | 2, v: Range): CubeCut => {
    const next = [...cut] as CubeCut;
    next[axis * 2] = v[0];
    next[axis * 2 + 1] = v[1];
    return next;
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto"
      data-testid="context-inspect-toolbar"
      data-state={open ? "open" : "armed"}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <Toolbar.Root
        aria-label="Inspect"
        className="flex flex-wrap items-center gap-1"
        data-testid="context-toolbar-l1"
      >
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Exit Inspect" onClick={onExit}>
          <XIcon className="size-4" />
        </Button>
        <span className="text-sm font-medium">Inspect{open ? ` · ${Math.round(sizeUm)} µm` : ""}</span>
        {open ? <StatusChip load={load} /> : <span className="text-muted-foreground text-xs">Click to place</span>}
        {open ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label="Save window"
            data-saved={String(saved)}
            disabled={saved || !canSave}
            onClick={onSave}
          >
            {saved ? <BookmarkCheckIcon aria-hidden /> : <BookmarkPlusIcon aria-hidden />}
            {saved ? "Saved" : "Save"}
          </Button>
        ) : null}
        <ToggleGroup
          size="sm"
          spacing={1}
          aria-label="Camera"
          value={settings.preset ? [settings.preset] : []}
          onValueChange={(next) => {
            const picked = next[0];
            if (picked) patch({ preset: picked as ViewPreset });
          }}
        >
          <ToggleGroupItem value="top" role="radio" aria-checked={settings.preset === "top"} aria-label="Top view">
            Top
          </ToggleGroupItem>
          <ToggleGroupItem value="iso" role="radio" aria-checked={settings.preset === "iso"} aria-label="Oblique view">
            Iso
          </ToggleGroupItem>
          <ToggleGroupItem value="side" role="radio" aria-checked={settings.preset === "side"} aria-label="Side view">
            Side
          </ToggleGroupItem>
        </ToggleGroup>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Move"
          aria-pressed={settings.move}
          disabled={!settings.open}
          onClick={() => patch({ move: !settings.move })}
        >
          <HandIcon className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Reset view"
          onClick={() => patch({ resetTick: settings.resetTick + 1 })}
        >
          <RotateCcwIcon className="size-4" />
        </Button>
      </Toolbar.Root>

      <section aria-label="Image" data-testid="adjust-image" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Label htmlFor="inspect-show-image">Show image</Label>
            <Switch
              id="inspect-show-image"
              size="sm"
              aria-label="Show image"
              data-testid="layer-toggle-image"
              checked={settings.showImage}
              onCheckedChange={(showImage) => patch({ showImage })}
            />
          </div>
          <Button type="button" variant="ghost" size="xs" aria-label="Reset image" onClick={() => onReset("image")}>
            Reset
          </Button>
        </div>
        <ToggleGroup
          size="sm"
          spacing={1}
          aria-label="Image projection"
          value={[settings.imageMode]}
          onValueChange={(next) => {
            const picked = next[0];
            if (picked) patch({ imageMode: picked as CubeSettings["imageMode"] });
          }}
        >
          <ToggleGroupItem value="additive" role="radio" aria-checked={settings.imageMode === "additive"}>
            Additive
          </ToggleGroupItem>
          <ToggleGroupItem value="mip" role="radio" aria-checked={settings.imageMode === "mip"} aria-label="MIP">
            MIP
          </ToggleGroupItem>
        </ToggleGroup>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            render={<Button type="button" variant="ghost" size="sm" aria-label="Palette" />}
          >
            <PaletteSwatch name={render.palette} />
            <span className="flex-1 truncate text-left text-xs">{render.palette}</span>
            <ChevronDownIcon aria-hidden className="size-2.5 shrink-0 opacity-70" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="start" sideOffset={4}>
            <DropdownMenuRadioGroup
              value={render.palette}
              onValueChange={(v) => patch({ render: { palette: v as PaletteName } })}
            >
              {PALETTES.map((name) => (
                <DropdownMenuRadioItem key={name} value={name} closeOnClick className="gap-2 text-xs">
                  <PaletteSwatch name={name} />
                  {name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <div
          onPointerDownCapture={() => setHeldContrastMax(contrastMax)}
          onLostPointerCapture={() => setHeldContrastMax(null)}
        >
          <RangeSlider
            label="Contrast"
            unit=""
            min={0}
            max={contrastMax}
            step={1}
            value={settings.contrast}
            onLive={(v) => patch({ contrast: v })}
            onCommit={(v) => {
              patch({ contrast: v });
              onContrastCommit(v);
              setHeldContrastMax(null);
            }}
          />
        </div>
        <ScalarSlider
          label="Image alpha"
          min={0}
          max={1}
          step={0.05}
          value={render.imageAlpha}
          onValueChange={(imageAlpha) => patch({ render: { imageAlpha } })}
        />
        <ScalarSlider
          label="Image gamma"
          min={-GAMMA_LOG2}
          max={GAMMA_LOG2}
          step={0.05}
          value={gammaLog2}
          onValueChange={(v) => patch({ render: { imageGamma: 2 ** v } })}
        />
      </section>

      <section aria-label="Labels" data-testid="adjust-labels" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Label htmlFor="inspect-show-labels">Show labels</Label>
            <Switch
              id="inspect-show-labels"
              size="sm"
              aria-label="Show labels"
              data-testid="layer-toggle-labels"
              checked={settings.showLabels}
              disabled={!labelsAvailable}
              onCheckedChange={(showLabels) => patch({ showLabels })}
            />
          </div>
          <Button type="button" variant="ghost" size="xs" aria-label="Reset labels" onClick={() => onReset("labels")}>
            Reset
          </Button>
        </div>
        <ScalarSlider
          label="Label opacity"
          min={0}
          max={1}
          step={0.05}
          value={render.cellAlpha}
          onValueChange={(cellAlpha) => patch({ render: { cellAlpha } })}
        />
      </section>

      <section aria-label="Cross-section" data-testid="context-cube-cross" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">Cross-section</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label="Reset cross-section"
            data-testid="context-cross-toggle"
            onClick={() => onReset("cuts")}
          >
            Reset
          </Button>
        </div>
        <div data-testid="context-cube-cuts" className="flex flex-col gap-2">
          {cutRanges ? (
            <>
              {(
                [
                  [0, "X cut", cutRanges.x, true],
                  [1, "Y cut", cutRanges.y, true],
                  [2, "Z cut", cutRanges.z, false],
                ] as const
              ).map(([axis, label, range, fromEdge]) => (
                <RangeSlider
                  key={label}
                  label={label}
                  unit="µm"
                  min={range[0]}
                  max={range[1]}
                  step={1}
                  value={[cut[axis * 2]!, cut[axis * 2 + 1]!]}
                  offset={fromEdge ? range[0] : 0}
                  onLive={(v) => onCutLive(withAxis(axis, v))}
                  onCommit={(v) => onCutCommit(withAxis(axis, v))}
                />
              ))}
            </>
          ) : (
            <ChromeLoadIndicator
              testId="inspect-cross-load"
              phase="loading"
              message="Loading volume…"
            />
          )}
        </div>
      </section>
    </div>
  );
}

export function InspectNoVolume({ onExit }: { onExit: () => void }) {
  return (
    <div className="flex flex-col gap-2" data-testid="context-inspect-toolbar">
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Exit Inspect" onClick={onExit}>
        <XIcon className="size-4" />
      </Button>
      <div className="flex items-start gap-2 text-sm" data-testid="context-inspect-no-volume">
        <BoxIcon aria-hidden className="mt-0.5 size-3.5" />
        No 3D image: build the widget from a SpatialData with a 3D image
      </div>
    </div>
  );
}
