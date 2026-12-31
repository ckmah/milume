import type { ReactNode } from "react";
import { Toolbar } from "@base-ui/react/toolbar";
import { CompassIcon, LayersIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Separator } from "@/components/ui/separator";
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

/** The drawer's way in. Inspect has its own rail tool, which opens the drawer itself. */
const DRAWER_PAGES = [
  ["layers", LayersIcon],
  ["explore", CompassIcon],
] as const;

/** The drawer has no tab strip: the rail picks the page and the header names it. Info is part of Cells. */
const DRAWER_TITLE: Record<ShellTab, string> = { layers: "Layers", explore: "Cells", info: "Cells", inspect: "Inspect" };

function isShellTab(value: string): value is ShellTab {
  return (SHELL_TABS as readonly string[]).includes(value);
}

/**
 * 40px rail, panel, plot. Docked, the panel is a column of its own. As a drawer it
 * slides over the plot from a rail button, and the overview and top bar sit on the plot.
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
  drawer = false,
  pinned = false,
  topBar,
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
  drawer?: boolean;
  /** Drawer only: take a column instead of sliding over the plot, so it cannot cover the cube. */
  pinned?: boolean;
  /** Drawer only: options for the active tool or the selected object. */
  topBar?: ReactNode;
}) {
  const page = drawer && tab === "info" ? "explore" : tab;
  return (
    <div
      className={cn("landmarks-shell", drawer && "landmarks-shell--drawer", drawer && pinned && "landmarks-shell--pinned")}
      data-testid="landmarks-shell"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (!drawer || !open || event.key !== "Escape") return;
        // Only from the panel or its buttons: a menu inside is portalled out, and keeps its own Escape.
        const from = event.target as HTMLElement;
        if (!from.closest("[data-owns-escape]")) return;
        if (from instanceof HTMLInputElement && from.type !== "range" && from.value) return;
        onOpenChange(false);
      }}
    >
      <Toolbar.Root
        orientation="vertical"
        aria-label="Landmarks rail"
        className="landmarks-shell__rail"
        data-testid="landmarks-rail"
      >
        {rail}
        {drawer ? (
          <div className="landmarks-shell__pages" data-owns-escape={open ? "" : undefined}>
            <Separator className="landmarks-shell__rule" />
            {DRAWER_PAGES.map(([id, Icon]) => {
              const active = open && page === id;
              return (
                <Button
                  key={id}
                  type="button"
                  variant={active ? "secondary" : "ghost"}
                  size="icon-sm"
                  className="landmarks-hit"
                  aria-label={DRAWER_TITLE[id]}
                  aria-pressed={active}
                  title={DRAWER_TITLE[id]}
                  data-testid={`drawer-${id}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onTabChange(id);
                    onOpenChange(!active);
                  }}
                >
                  <Icon className="size-4" />
                </Button>
              );
            })}
          </div>
        ) : (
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
            {open ? <PanelLeftCloseIcon className="size-4" /> : <PanelLeftOpenIcon className="size-4" />}
          </Button>
        )}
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
        data-owns-escape={drawer && open ? "" : undefined}
        data-tab={page}
      >
        <CollapsibleContent className="landmarks-shell__panel">
          <Tabs
            value={page}
            onValueChange={(value) => {
              if (isShellTab(value)) onTabChange(value);
            }}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            {drawer ? (
              <header className="landmarks-shell__header">
                <h2 data-testid="panel-title">{DRAWER_TITLE[page]}</h2>
                <Button type="button" variant="ghost" size="icon" aria-label="Close panel" onClick={() => onOpenChange(false)}>
                  <XIcon />
                </Button>
              </header>
            ) : (
              <TabsList aria-label="Panel" className="landmarks-shell__tabs">
                {SHELL_TABS.map((id) => (
                  <TabsTrigger key={id} value={id}>
                    {TAB_LABEL[id]}
                  </TabsTrigger>
                ))}
              </TabsList>
            )}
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
          {drawer && !pinned ? null : (
            <div className="landmarks-shell__footer" data-testid="panel-footer">
              {footer}
            </div>
          )}
        </CollapsibleContent>
      </Collapsible>
      <div className="landmarks-shell__plot">
        {plot}
        {plotEdge}
        {drawer ? (
          <>
            <div className="landmarks-shell__topbar" data-testid="top-bar">
              {topBar}
            </div>
            {/* Pinned, the minimap goes to the panel foot: on the plot it would cover the cube. */}
            {pinned ? null : (
              <div className="landmarks-shell__overview" data-testid="plot-overview">
                {footer}
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
