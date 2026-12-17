import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parseChannelHex } from "@/widgets/volume-cube/tint-palette";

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

function findPicker(trigger: HTMLElement | null, name: string): HTMLElement | null {
  if (!trigger) return null;
  const sel = `[data-testid="channel-color-picker-${CSS.escape(name)}"]`;
  const root = trigger.getRootNode();
  if (root instanceof Document || root instanceof ShadowRoot) {
    const hit = root.querySelector(sel);
    if (hit instanceof HTMLElement) return hit;
  }
  const fallback = document.querySelector(sel);
  return fallback instanceof HTMLElement ? fallback : null;
}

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

  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    let host: HTMLElement | null = null;
    let pickerEl: HTMLElement | null = null;
    const place = () => {
      const trigger = triggerRef.current;
      const panel = trigger?.closest("[data-shell-panel]");
      const picker = findPicker(trigger, name);
      if (!(panel instanceof HTMLElement) || !picker) return false;
      pickerEl = picker;
      picker.style.visibility = "hidden";
      host = picker.parentElement;
      const pickerBox = picker.getBoundingClientRect();
      if (pickerBox.width < 1 || (pickerBox.left === 0 && pickerBox.top === 0)) return false;
      if (host instanceof HTMLElement) host.style.marginLeft = "";
      picker.style.translate = "";
      const gap = 8;
      let shift = panel.getBoundingClientRect().right - picker.getBoundingClientRect().left + gap;
      if (shift > 0 && host instanceof HTMLElement) {
        host.style.marginLeft = `${shift}px`;
        shift = panel.getBoundingClientRect().right - picker.getBoundingClientRect().left + gap;
      }
      if (shift > 0) picker.style.translate = `${shift}px 0`;
      return picker.getBoundingClientRect().left >= panel.getBoundingClientRect().right - 1;
    };
    const tick = () => {
      cancelAnimationFrame(frame);
      if (!place()) {
        frame = requestAnimationFrame(tick);
        return;
      }
      frame = requestAnimationFrame(() => {
        if (!place()) {
          tick();
          return;
        }
        if (pickerEl) pickerEl.style.visibility = "";
      });
    };
    tick();
    const root = triggerRef.current?.getRootNode();
    const observeRoot = root instanceof Document || root instanceof ShadowRoot ? root : null;
    const obs = observeRoot
      ? new MutationObserver(() => {
          tick();
        })
      : null;
    if (obs && observeRoot) obs.observe(observeRoot, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      obs?.disconnect();
      if (host) host.style.marginLeft = "";
      if (pickerEl) {
        pickerEl.style.translate = "";
        pickerEl.style.visibility = "";
      }
    };
  }, [name, open]);

  const applyHex = (raw: string) => {
    setDraft(raw);
    const next = parseChannelHex(raw);
    if (next) onColorChange(next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon-xs"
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
      </PopoverTrigger>
      <PopoverContent
        data-testid={`channel-color-picker-${name}`}
        side="right"
        align="start"
        sideOffset={8}
        className="landmarks-channel-color-picker w-44"
      >
        <p className="m-0 truncate font-medium">{name} color</p>
        <ToggleGroup
          value={swatchValue ? [swatchValue] : []}
          onValueChange={(next) => {
            const picked = next[0];
            if (picked) {
              onColorChange(picked);
              setOpen(false);
            }
          }}
          className="grid w-full grid-cols-4"
          spacing={1}
        >
          {CHANNEL_COLOR_SWATCHES.map((swatch) => (
            <ToggleGroupItem
              key={swatch.value}
              value={swatch.value}
              role="radio"
              aria-checked={swatchValue === swatch.value}
              aria-label={swatch.label}
              data-testid={`channel-color-swatch-${swatch.label}`}
              className="size-7 p-0"
            >
              <span
                aria-hidden
                className="size-5 rounded-sm ring-1 ring-foreground/30"
                style={{ backgroundColor: swatch.value }}
              />
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Field>
          <FieldLabel htmlFor={fieldId}>Hex</FieldLabel>
          <Input
            id={fieldId}
            value={draft}
            spellCheck={false}
            aria-invalid={draftInvalid || undefined}
            data-testid={`channel-color-hex-${name}`}
            className="font-mono tabular-nums"
            onChange={(event) => applyHex(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
          />
        </Field>
        <Button type="button" variant="ghost" size="xs" onClick={() => onColorChange(null)}>
          Reset
        </Button>
      </PopoverContent>
    </Popover>
  );
}
