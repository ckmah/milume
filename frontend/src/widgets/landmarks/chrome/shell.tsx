import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { Toolbar } from "@base-ui/react/toolbar";
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ChromeTooltipSideContext } from "./primitives";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

/** One panel page. Inspect is a tab here; its tools stay the existing components. */
export const SHELL_TABS = ["layers", "explore", "info", "inspect"] as const;
export type ShellTab = (typeof SHELL_TABS)[number];

const TAB_LABEL: Record<ShellTab, string> = {
  layers: "Layers",
  explore: "Explore",
  info: "Info",
  inspect: "Inspect",
};

const TAP_HIDE_MS = 4000;

function isShellTab(value: string): value is ShellTab {
  return (SHELL_TABS as readonly string[]).includes(value);
}

/**
 * Docked shell: 40px rail, fixed-width collapsible panel, plot in the remaining column.
 * Opacity fade is CSS on `.landmarks-shell` (hover, focus, tap). No JS tween.
 */
export function LandmarkShell({
  open,
  onOpenChange,
  tab,
  onTabChange,
  minimiseChip,
  rail,
  layers,
  explore,
  info,
  inspect,
  footer,
  plot,
  plotEdge,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: ShellTab;
  onTabChange: (tab: ShellTab) => void;
  /** Minimise still draws the color chip on the same dock. */
  minimiseChip: boolean;
  rail: ReactNode;
  layers: ReactNode;
  explore: ReactNode;
  info: ReactNode;
  inspect: ReactNode;
  footer: ReactNode;
  plot: ReactNode;
  plotEdge: ReactNode;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const tapTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(tapTimer.current), []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse") return;
    const node = shellRef.current;
    if (!node) return;
    node.dataset.tap = "";
    window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => {
      delete node.dataset.tap;
    }, TAP_HIDE_MS);
  };

  return (
    <div
      ref={shellRef}
      className="landmarks-shell"
      data-testid="landmarks-shell"
      tabIndex={-1}
      onPointerDown={onPointerDown}
    >
      <Toolbar.Root
        orientation="vertical"
        aria-label="Landmarks rail"
        className="landmarks-shell__rail"
        data-testid="landmarks-rail"
      >
        <ChromeTooltipSideContext.Provider value="right">{rail}</ChromeTooltipSideContext.Provider>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="landmarks-hit"
          aria-label={open ? "Collapse left panel" : "Show left panel"}
          data-testid="shell-panel-toggle"
          onClick={(event) => {
            event.stopPropagation();
            onOpenChange(!open);
          }}
        >
          {open ? (
            <PanelLeftCloseIcon className="size-4" />
          ) : (
            <PanelLeftOpenIcon className="size-4" />
          )}
        </Button>
      </Toolbar.Root>
      <Collapsible
        open={open}
        onOpenChange={onOpenChange}
        className={cn(
          "landmarks-shell__slot landmarks__chrome-dock landmarks__chrome-dock--left landmarks__chrome-dock--right",
          minimiseChip && "landmarks__chrome-dock--right-chip",
        )}
        data-collapsed={open ? "false" : "true"}
        data-shell-panel=""
        data-tab={tab}
      >
        <CollapsibleContent className="landmarks-shell__panel">
          <Tabs
            value={tab}
            onValueChange={(value) => {
              if (isShellTab(value)) onTabChange(value);
            }}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <TabsList aria-label="Panel" className="landmarks-shell__tabs">
              {SHELL_TABS.map((id) => (
                <TabsTrigger key={id} value={id}>
                  {TAB_LABEL[id]}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="layers" className="landmarks-shell__page">
              {layers}
            </TabsContent>
            <TabsContent value="explore" className="landmarks-shell__page">
              {explore}
            </TabsContent>
            <TabsContent value="info" className="landmarks-shell__page">
              {info}
            </TabsContent>
            <TabsContent value="inspect" className="landmarks-shell__page">
              {inspect}
            </TabsContent>
          </Tabs>
          <div className="landmarks-shell__footer" data-testid="panel-footer">
            {footer}
          </div>
        </CollapsibleContent>
      </Collapsible>
      <div className="landmarks-shell__plot">
        {plot}
        {plotEdge}
      </div>
    </div>
  );
}
