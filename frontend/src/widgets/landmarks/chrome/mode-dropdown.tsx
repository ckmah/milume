import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { MODE_LABELS, MODE_SHORTCUTS } from "../helpers";
import {
  ChromeTooltip,
  chromeHitWideClass,
  chromeMenuClass,
  modeIcon,
} from "./primitives";
import { useWidgetPortalContainer } from "./use-widget-portal";

/** Last-used mode per group (keyed by `modes.join()`), remembered across renders. */
const lastUsedByGroup = new Map<string, string>();

/** E2E harness only: forget remembered tools so a remounted widget starts like a fresh page. */
export function resetModeDropdownMemory() {
  lastUsedByGroup.clear();
}

/**
 * Left click arms the last-used mode in `modes` (default `modes[0]`);
 * right click or the chevron opens the menu to pick a specific mode.
 * Shared by the lasso/geometry dropdown ("shape") and the landmark
 * tool dropdown ("landmark").
 */
export function ModeDropdown({
  modes,
  mode,
  onMode,
  fallbackLabel,
  menuNoun,
  defaultMode: defaultModeProp,
}: {
  modes: string[];
  mode: string;
  onMode: (mode: string) => void;
  fallbackLabel: string;
  menuNoun: string;
  /** When set and in `modes`, used instead of `modes[0]` until the user picks a mode in this group. */
  defaultMode?: string;
}) {
  const [open, setOpen] = useState(false);
  const [wrapRef] = useWidgetPortalContainer();

  if (!modes.length) return null;
  const key = modes.join(",");
  const active = modes.includes(mode);
  const groupDefault =
    defaultModeProp && modes.includes(defaultModeProp)
      ? defaultModeProp
      : modes[0];
  const defaultMode = lastUsedByGroup.get(key) ?? groupDefault;
  const current = active ? mode : defaultMode;
  const Icon = modeIcon(current);
  const label = MODE_LABELS[current] ?? fallbackLabel;

  const armMode = (next: string) => {
    lastUsedByGroup.set(key, next);
    onMode(next);
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <div ref={wrapRef} className="relative">
        <ChromeTooltip
          label={`${label} · right-click for ${menuNoun}`}
          shortcut={MODE_SHORTCUTS[current]}
        >
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className={chromeHitWideClass}
                aria-label={`${label}. Right-click for ${menuNoun} menu.`}
                aria-pressed={active}
                aria-haspopup="menu"
                onPointerDown={(e) => {
                  if (e.button === 0) {
                    e.preventDefault();
                    if (!active) armMode(defaultMode);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpen(true);
                }}
              />
            }
          >
            <Icon className="size-4" />
            <ChevronDownIcon className="size-2.5 shrink-0 opacity-70" />
          </DropdownMenuTrigger>
        </ChromeTooltip>
        <DropdownMenuContent
          align="start"
          sideOffset={8}
          className={chromeMenuClass}
        >
          <DropdownMenuRadioGroup
            value={current}
            onValueChange={(next) => {
              if (typeof next === "string" && next) armMode(next);
            }}
          >
            {modes.map((id) => {
              const ItemIcon = modeIcon(id);
              const itemLabel = MODE_LABELS[id] ?? id;
              return (
                <DropdownMenuRadioItem
                  key={id}
                  value={id}
                  closeOnClick
                  className="gap-2 py-1 text-xs"
                >
                  <ItemIcon className="size-3.5" />
                  <span className="flex-1">{itemLabel}</span>
                  {MODE_SHORTCUTS[id] ? (
                    <span className="text-[10px] text-muted-foreground tabular-nums">
                      {MODE_SHORTCUTS[id]}
                    </span>
                  ) : null}
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </div>
    </DropdownMenu>
  );
}
