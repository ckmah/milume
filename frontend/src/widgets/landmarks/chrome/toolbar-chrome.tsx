import {
  BoxIcon,
  CircleIcon,
  HandIcon,
  LassoIcon,
  LocateIcon,
  MousePointer2Icon,
  MoveUpRightIcon,
  PentagonIcon,
  ShapesIcon,
  SplineIcon,
  SplinePointerIcon,
  SquareIcon,
  type LucideProps,
} from "lucide-react";
import type { ComponentType, ReactElement } from "react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { MODE_LABELS, MODE_SHORTCUTS } from "../helpers";

function FilledCircleIcon(props: LucideProps) {
  return <CircleIcon {...props} fill="currentColor" strokeWidth={0} />;
}

const MODE_ICONS: Record<string, ComponentType<LucideProps>> = {
  select: MousePointer2Icon,
  node: SplinePointerIcon,
  move: HandIcon,
  probe: LocateIcon,
  inspect: BoxIcon,
  selection: LassoIcon,
  lasso: LassoIcon,
  polygon: PentagonIcon,
  rectangle: SquareIcon,
  ellipse: CircleIcon,
  point: FilledCircleIcon,
  line: MoveUpRightIcon,
  spline: SplineIcon,
  shape: PentagonIcon,
};

export function modeIcon(mode: string) {
  return MODE_ICONS[mode] ?? ShapesIcon;
}

export const TOOLBAR_CLASS =
  "landmarks-float landmarks-float--toolbar landmarks-toolbar pointer-events-auto";

export const chromeHitClass = "landmarks-hit";
export const chromeHitOnClass = "landmarks-hit--on";
export const chromeHitWideClass = "landmarks-hit landmarks-hit--wide";
export const chromeHitTextClass = "landmarks-hit landmarks-hit--text";
export const CHIP_CLASS = "landmarks-chip";
export const TOOLBAR_CAPTION = "landmarks-toolbar-caption";
export const chromeMenuClass =
  "landmarks-menu z-50 min-w-[9rem] overflow-hidden border border-border bg-popover text-popover-foreground shadow-md";

export function ToolbarDivider() {
  return <span className="landmarks-toolbar-divider inline-block w-2 shrink-0" aria-hidden />;
}

export function Hint({
  label,
  shortcut,
  side,
  children,
}: {
  label: string;
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side={side} sideOffset={8}>
        <span>{label}</span>
        {shortcut ? <span className="text-muted-foreground">{shortcut}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}

type SwatchVariant = "solid" | "landmark" | "selection";

export function ColorSwatch({
  color,
  variant = "solid",
  fillOpacity = 0.25,
  className,
}: {
  color?: string;
  variant?: SwatchVariant;
  fillOpacity?: number;
  className?: string;
}) {
  if (variant === "landmark") {
    const pct = Math.round(Math.min(1, Math.max(0, fillOpacity)) * 100);
    return (
      <span
        className={cn(
          "landmarks-layer-swatch landmarks-layer-swatch--landmark inline-block shrink-0",
          !color && "border-border",
          className,
        )}
        style={
          color
            ? {
                borderColor: color,
                backgroundColor: `color-mix(in srgb, ${color} ${pct}%, transparent)`,
              }
            : undefined
        }
        aria-hidden
      />
    );
  }
  if (variant === "selection") {
    return (
      <span
        className={cn(
          "landmarks-layer-swatch landmarks-layer-swatch--selection inline-block shrink-0",
          !color && "border-border",
          className,
        )}
        style={color ? { borderColor: color } : undefined}
        aria-hidden
      />
    );
  }
  return (
    <span
      className={cn(
        "landmarks-layer-swatch inline-block shrink-0 ring-1 ring-border",
        !color && "bg-muted-foreground/40",
        className,
      )}
      style={color ? { backgroundColor: color } : undefined}
      aria-hidden
    />
  );
}

export function ModeToggle({
  modes,
  value,
  onChange,
}: {
  modes: string[];
  value: string;
  onChange: (mode: string) => void;
}) {
  if (!modes.length) return null;
  return (
    <TooltipProvider delay={80}>
    <ToggleGroup
      variant="default"
      size="sm"
      spacing={1}
      orientation="vertical"
      value={value ? [value] : []}
      className="landmarks-mode-toggle gap-1"
      onValueChange={(next) => {
        // Pressing the active tool again reports it too: empty means it was re-clicked.
        const picked = next[0] ?? value;
        if (picked) onChange(picked);
      }}
    >
      {modes.map((mode) => {
        const Icon = modeIcon(mode);
        const label = MODE_LABELS[mode] ?? mode;
        return (
          <ToggleGroupItem
            key={mode}
            value={mode}
            role="radio"
            aria-checked={value === mode}
            aria-label={label}
            className={chromeHitClass}
          >
            <Hint label={label} shortcut={MODE_SHORTCUTS[mode]} side="right">
              <span className="inline-flex size-full items-center justify-center">
                <Icon />
              </span>
            </Hint>
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
    </TooltipProvider>
  );
}
