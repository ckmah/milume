import { useId, useRef, useState, useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover } from "@/lib/widget-popup-portal";
import { cn } from "@/lib/utils";
import { parseChannelHex } from "@/widgets/volume-cube/tint-palette";

import {
  ColorSelector,
  ColorSelectorItem,
  ColorSelectorList,
} from "./color-selector";

/** Fluorescence colours. Saturated and separable on a black image. */
export const CHANNEL_COLOR_SWATCHES = [
  { value: "#ffffff", label: "White" },
  { value: "#3d7dff", label: "Blue" },
  { value: "#00d5ff", label: "Cyan" },
  { value: "#3ddc3d", label: "Green" },
  { value: "#ffd60a", label: "Yellow" },
  { value: "#ff8a00", label: "Orange" },
  { value: "#ff3b3b", label: "Red" },
  { value: "#ff3df0", label: "Magenta" },
] as const;

export function ChannelColorPicker({
  name,
  color,
  onColorChange,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
}: {
  name: string;
  color: string;
  /** A hex writes that color. `null` clears it back to the channel default. */
  onColorChange: (next: string | null) => void;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = openProp ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const [draft, setDraft] = useState(color);
  const fieldId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const swatchValue = CHANNEL_COLOR_SWATCHES.some((swatch) => swatch.value === color) ? color : "";
  const draftInvalid = draft.trim().length > 0 && parseChannelHex(draft) == null;

  useEffect(() => {
    setDraft(color);
  }, [color]);

  const applyHex = (raw: string) => {
    setDraft(raw);
    const next = parseChannelHex(raw);
    if (next) onColorChange(next);
  };

  const widget = triggerRef.current?.closest(".milume-widget") ?? undefined;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon-xs"
            className={cn(
              "landmarks-channel-color-dot p-0",
              "hover:bg-[var(--lm-hit-hover-bg)] data-open:bg-[var(--lm-hit-hover-bg)]",
            )}
            data-testid={`channel-color-${name}`}
            aria-label={`Color for ${name}: ${color}`}
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") event.stopPropagation();
            }}
          />
        }
      >
        <span
          className="landmarks-layer-swatch landmarks-channel-color-swatch pointer-events-none"
          style={{ backgroundColor: color }}
          aria-hidden
        />
      </Popover.Trigger>
      <Popover.Portal>
      <Popover.Positioner
        anchor={() => triggerRef.current?.closest("[data-shell-panel]") ?? triggerRef.current}
        side="right"
        align="start"
        sideOffset={8}
        collisionPadding={8}
        collisionBoundary={widget}
        collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
        className="isolate z-50"
      >
      <Popover.Popup
        data-testid={`channel-color-picker-${name}`}
        className="landmarks-float landmarks-float--panel tact-popup landmarks-channel-color-picker z-50 flex w-44 origin-(--transform-origin) flex-col gap-2 rounded-lg bg-popover p-2.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden"
      >
        <div className="flex items-center gap-2">
          <span
            className="size-3.5 shrink-0 rounded-sm ring-1 ring-foreground/30"
            style={{ backgroundColor: color }}
            aria-hidden
          />
          <p className="m-0 min-w-0 flex-1 truncate text-xs font-medium leading-4">{name} color</p>
        </div>
        <ColorSelector
          className="mt-2"
          value={swatchValue}
          name={`${name}-color`}
          onValueChange={(next) => onColorChange(next)}
          onClick={(event) => {
            const target = event.target;
            if (target instanceof Element && target.closest("label")) setOpen(false);
          }}
        >
          <ColorSelectorList>
            {CHANNEL_COLOR_SWATCHES.map((swatch) => (
              <ColorSelectorItem
                key={swatch.value}
                value={swatch.value}
                color={swatch.value}
                label={swatch.label}
                data-testid={`channel-color-swatch-${swatch.label}`}
              />
            ))}
          </ColorSelectorList>
        </ColorSelector>
        <label className="mt-2 block text-[11px] text-muted-foreground" htmlFor={fieldId}>
          Hex
        </label>
        <Input
          id={fieldId}
          value={draft}
          spellCheck={false}
          aria-invalid={draftInvalid || undefined}
          data-testid={`channel-color-hex-${name}`}
          className="mt-1 h-7 px-2 font-mono text-xs tabular-nums"
          onChange={(event) => applyHex(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
        />
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="mt-1 h-6 px-1 text-xs text-muted-foreground"
          onClick={() => onColorChange(null)}
        >
          Reset
        </Button>
      </Popover.Popup>
      </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
