import { RotateCcwIcon } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

import { formatSliderReadout } from "./slider-readout";

/** Scalar thumb, or a two-thumb range. Length 2 is the range. */
export type SliderValue = number | readonly [number, number];

function isRange(value: SliderValue): value is readonly [number, number] {
  return Array.isArray(value);
}

function asSliderValue(next: number | readonly number[], previous: SliderValue): SliderValue {
  if (isRange(previous)) {
    const pair = Array.isArray(next) ? next : [next, next];
    const lo = pair[0] ?? previous[0];
    const hi = pair[1] ?? previous[1];
    return [Math.min(lo, hi), Math.max(lo, hi)];
  }
  if (Array.isArray(next)) return next[0] ?? previous;
  return typeof next === "number" ? next : previous;
}

function readoutText(
  value: SliderValue,
  step: number,
  formatValue?: (value: number) => string,
): string {
  if (isRange(value)) {
    const lo = formatValue ? formatValue(value[0]) : formatSliderReadout(value[0], step);
    const hi = formatValue ? formatValue(value[1]) : formatSliderReadout(value[1], step);
    return `${lo}–${hi}`;
  }
  return formatValue ? formatValue(value) : formatSliderReadout(value, step);
}

/** Stock Slider names the group; thumbs stay unnamed unless the hidden inputs are labeled. */
function nameSliderInputs(host: HTMLElement, name: string, range: boolean) {
  const inputs = host.querySelectorAll<HTMLInputElement>("[data-slot='slider-thumb'] input");
  inputs.forEach((input, index) => {
    const label = range ? `${name}, ${index === 0 ? "minimum" : "maximum"}` : name;
    input.setAttribute("aria-label", label);
  });
}

/** Label, stock Slider, readout, and an optional ghost reset on one centered row. */
export function SliderField({
  label,
  ariaLabel,
  value,
  min,
  max,
  step = 1,
  onValueChange,
  onValueCommit,
  formatValue,
  onReset,
  resetLabel,
  resetTestId,
  testId,
  disabled = false,
  className,
}: {
  label: string;
  ariaLabel?: string;
  value: SliderValue;
  min: number;
  max: number;
  step?: number;
  onValueChange: (value: SliderValue) => void;
  onValueCommit?: (value: SliderValue) => void;
  formatValue?: (value: number) => string;
  onReset?: () => void;
  resetLabel?: string;
  resetTestId?: string;
  testId?: string;
  disabled?: boolean;
  className?: string;
}) {
  const name = ariaLabel ?? label;
  const text = readoutText(value, step, formatValue);
  const range = isRange(value);
  const sliderValue = range ? [value[0], value[1]] : [value];
  const hostRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host) nameSliderInputs(host, name, range);
  });

  return (
    <Field
      ref={hostRef}
      orientation="horizontal"
      data-testid={testId}
      data-disabled={disabled ? "true" : undefined}
      className={cn("min-w-0 flex-1 items-center gap-2", className)}
    >
      <FieldLabel className="max-w-[42%] shrink-0 truncate" title={label}>
        {label}
      </FieldLabel>
      <Slider
        aria-label={name}
        min={min}
        max={max}
        step={step}
        value={sliderValue}
        disabled={disabled}
        className="min-w-0 flex-1"
        onValueChange={(next) => onValueChange(asSliderValue(next, value))}
        onValueCommitted={
          onValueCommit ? (next) => onValueCommit(asSliderValue(next, value)) : undefined
        }
      />
      <span
        className="shrink-0 text-foreground tabular-nums group-data-[disabled=true]/field:text-muted-foreground"
        title={text}
        data-slider-readout=""
      >
        {text}
      </span>
      {onReset ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={resetLabel ?? `Reset ${label}`}
          disabled={disabled}
          data-testid={resetTestId}
          onClick={(event) => {
            event.stopPropagation();
            onReset();
          }}
        >
          <RotateCcwIcon />
        </Button>
      ) : null}
    </Field>
  );
}
