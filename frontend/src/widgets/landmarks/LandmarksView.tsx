import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import "./chrome/motion/skip-motion";

import { useNotebookTheme } from "@/hooks/use-notebook-theme";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import type { CellColoring } from "@/widgets/volume-cube/cell-lut-extension";
import type { MeshLook } from "@/widgets/volume-cube/cell-mesh";
import { ChunkCache } from "@/widgets/volume-cube/chunk-cache";
import { volumeCommClientFor } from "@/widgets/volume-cube/volume-comm";
import type { CubeOverlay } from "@/widgets/volume-cube/overlay-layers";
import type { MapAlign } from "@/widgets/volume-cube/use-inspect-tilt";
import { PREVIEW_REGION_BUDGET, WINDOW_VOXEL_BUDGET } from "@/widgets/volume-cube/window-source";

import { decodeF32Base64, decodeI32Base64 } from "./binary";
import {
  LayersPanel,
  MinimapPanel,
  SelectionToolbar,
  FullscreenButton,
  Topbar,
  ZoomControls,
  toInspectLoad,
  LandmarkCanvasMenu,
  ViewCta,
  ExploreTab,
  CanvasRulers,
  CubeImmersive,
  InspectTab,
  InspectNoVolume,
  PlotLoadIndicator,
  DepthRail,
  ViewControls,
  ToolBar,
  CellsPage,
  ObjectSummary,
  toolHasOptions,
} from "./chrome";
import { InfoPanel } from "./chrome/info-panel";
import { LandmarkShell, type ShellTab } from "./chrome/shell";
import type { ChipSnapshot } from "./chrome/cube-snapshots";
import { WidgetPortalContext } from "./chrome/widget-portal-context";
import { cubeCellColoring } from "./cube-highlight";
import { INSPECT_WINDOW_UM, mountEngine, type EngineHandle } from "./engine";
import {
  GEOMETRY_MODE_IDS,
  INTERACTION_MODE_IDS,
  LANDMARK_MODE_IDS,
  type AnyModel,
} from "./helpers";
import { wrapLandmarksModel } from "./model";
import { isWindowSaved, useInspectCube } from "./use-inspect-cube";
import { useHeadlessStateSync } from "./use-headless-state-sync";
import { useLandmarksModel } from "./use-landmarks-model";
import { usePointZExtent } from "./use-point-z-extent";
import { useWidgetFullscreen } from "./use-widget-fullscreen";
import { usePlotBootstrap } from "./use-plot-bootstrap";

const SHELL_HEIGHT = 550;
const MIN_HEIGHT = 400;
const MAX_HEIGHT = 1400;
const NARROW_BREAKPOINT = 640;
/** No cube open: nothing to colour. */
const NO_COLORING: CellColoring = { kind: "groups", groups: [] };

const InspectMinimapPanel = lazy(() =>
  import("./chrome/inspect-minimap-panel").then((m) => ({ default: m.InspectMinimapPanel })),
);

const ALL_MODES = [
  ...INTERACTION_MODE_IDS,
  ...GEOMETRY_MODE_IDS,
  ...LANDMARK_MODE_IDS,
];

export function LandmarksView({
  model,
  hostEl,
  defaultHeight = SHELL_HEIGHT,
  cubeBudgets,
  inspectWindowUm,
  labelAlpha,
  meshLook,
  unifiedView,
}: {
  hostEl: HTMLElement;
  model: AnyModel;
  /** Dev harness can pass a different initial shell height; notebooks keep the 550px default. */
  defaultHeight?: number;
  /** Harness only: voxel budgets for the cube's coarse step (`preview`) and fine level (`dock`). */
  cubeBudgets?: { preview: number; dock: number };
  /** Harness only: the Inspect window's side (µm). Tests that need a moving window smaller than 300 use this. */
  inspectWindowUm?: number;
  /** Harness only: live mesh opacity. */
  labelAlpha?: number;
  /** Harness only: the rest of the live mesh look. */
  meshLook?: Partial<MeshLook>;
  /** Harness only for now: the map tilts into the volume as it zooms in (one view, no Inspect switch). */
  unifiedView?: boolean;
}) {
  const dark = useNotebookTheme(hostEl.parentElement);
  const facade = useMemo(() => wrapLandmarksModel(model), [model]);
  const lm = useLandmarksModel(facade);
  const { hasZ: pointsHaveZ } = usePointZExtent(lm.points_data);
  const plotHostRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el) setRootEl((prev) => (prev === el ? prev : el));
  }, []);
  const engineRef = useRef<EngineHandle | null>(null);
  const [engine, setEngine] = useState<EngineHandle | null>(null);
  const plotBootstrap = usePlotBootstrap(engine);
  const [shellHeight, setShellHeight] = useState(defaultHeight);
  const [narrow, setNarrow] = useState(false);
  const [grouping, setGrouping] = useState(false);
  const [pseudospaceOrder, setPseudospaceOrder] = useState<string[]>([]);
  // The unified view gives the plot the width: its panel rests closed, as a drawer.
  const [panelOpen, setPanelOpen] = useState(!unifiedView);
  const [shellTab, setShellTab] = useState<ShellTab>("layers");
  const tabBeforeInspect = useRef<ShellTab>("layers");
  const [minimise, setMinimise] = useState(false);
  const [rightCardExpanded, setRightCardExpanded] = useState(false);
  const savedHeightRef = useRef<number | null>(null);
  const wasFullscreenRef = useRef(false);

  const inspectCube = useInspectCube(facade, lm, engine);
  useHeadlessStateSync(facade, engine, shellTab, setShellTab);
  // One decoded-chunk cache per widget, kept across cube opens.
  const chunkCache = useMemo(() => new ChunkCache(), []);
  const volumeComm = useMemo(() => volumeCommClientFor(model), [model]);
  // Inspect entry thumbnails by selection id, kept across cube opens (never
  // synced). The cube adds them; the Selections panel shows them. The Map is
  // mutable, so the cube bumps `snapshotVersion` when it adds one.
  const snapshots = useMemo(() => new Map<string, ChipSnapshot>(), []);
  const [snapshotVersion, bumpSnapshotVersion] = useReducer((n: number) => n + 1, 0);
  // Drop snapshots of deleted selections (ids are reused).
  useEffect(() => {
    const ids = new Set(lm.selections.map((s) => String(s.id)));
    for (const id of snapshots.keys()) if (!ids.has(id)) snapshots.delete(id);
  }, [lm.selections, snapshots]);
  // The dock stays inside WINDOW_VOXEL_BUDGET for HTTP and comm volumes alike.
  // The preview budget sizes the coarse first step.
  const budgets = useMemo(
    () =>
      cubeBudgets ?? {
        preview: PREVIEW_REGION_BUDGET,
        dock: WINDOW_VOXEL_BUDGET,
      },
    [cubeBudgets, volumeComm],
  );
  const { hasVolume, cube, patchCube } = inspectCube;

  // Decode each packed buffer once per string, and only when there is a cube.
  const points = useMemo(
    () => (hasVolume ? decodeF32Base64(lm.points_data) : null),
    [hasVolume, lm.points_data],
  );
  const codes = useMemo(
    () => (hasVolume && lm.category_codes ? decodeI32Base64(lm.category_codes) : null),
    [hasVolume, lm.category_codes],
  );
  const coloring = useMemo(() => {
    if (!cube.open || !points || lm.inspect_cx == null || lm.inspect_cy == null) return NO_COLORING;
    return cubeCellColoring({
      points,
      xBounds: lm.x_bounds,
      yBounds: lm.y_bounds,
      codes,
      columns: lm.category_columns.map((c) => ({
        name: c.name,
        labels: c.labels ?? [],
        palette: c.palette ?? [],
      })),
      activeCategory: lm.active_category,
      activeGenes: lm.active_genes ?? [],
      genes: lm.genes,
      geneScaleMode: lm.gene_scale_mode,
      geneLog1p: lm.gene_log1p,
      geneExpressionLogged: lm.gene_expression_logged,
      focus: {
        kind: lm.selected_kind,
        index: lm.selected_index,
        typeIndices: lm.selected_type_indices,
      },
      selections: lm.selections,
      window: { cx: lm.inspect_cx, cy: lm.inspect_cy, size: lm.inspect_size_um || INSPECT_WINDOW_UM },
    });
  }, [
    cube.open,
    points,
    lm.x_bounds,
    lm.y_bounds,
    codes,
    lm.category_columns,
    lm.active_category,
    lm.active_genes,
    lm.genes,
    lm.gene_version,
    lm.gene_scale_mode,
    lm.gene_log1p,
    lm.gene_expression_logged,
    lm.selected_kind,
    lm.selected_index,
    lm.selected_type_indices,
    lm.selections,
    lm.inspect_cx,
    lm.inspect_cy,
    lm.inspect_size_um,
  ]);
  const inspecting = lm.mode === "inspect";
  // The immersive cube shows only in Inspect (leaving Inspect also closes it).
  const cubeOpen = hasVolume && cube.open && inspecting;
  const [mapAlign, setMapAlign] = useState<MapAlign | null>(null);
  useEffect(() => {
    if (!engine || !cubeOpen) return;
    const read = () => {
      const vs = engine.getViewState();
      const zoom = vs?.zoom;
      const target = vs?.target;
      const cx = lm.inspect_cx;
      const cy = lm.inspect_cy;
      if (typeof zoom !== "number" || !target || cx == null || cy == null) return;
      const sizeUm = lm.inspect_size_um || INSPECT_WINDOW_UM;
      setMapAlign((prev) =>
        prev &&
        prev.zoom === zoom &&
        prev.targetX === target[0] &&
        prev.targetY === target[1] &&
        prev.cx === cx &&
        prev.cy === cy &&
        prev.sizeUm === sizeUm
          ? prev
          : { zoom, targetX: target[0]!, targetY: target[1]!, cx, cy, sizeUm },
      );
    };
    read();
    return engine.subscribeViewState(() => read());
  }, [engine, cubeOpen, lm.inspect_cx, lm.inspect_cy, lm.inspect_size_um]);

  // The user's landmarks, drawn in the cube views for context.
  const [landmarkGeometry, setLandmarkGeometry] = useState<CubeOverlay[] | null>(null);
  useEffect(() => {
    if (!engine || !hasVolume) return;
    const read = () => setLandmarkGeometry(engine.getLandmarkGeometry());
    read();
    return engine.subscribeLandmarks(read);
  }, [engine, hasVolume]);

  // Inspect is a panel tab. The panel stays pinned. Leaving restores the tab.
  useLayoutEffect(() => {
    if (inspecting) {
      setShellTab((current) => {
        if (current !== "inspect") tabBeforeInspect.current = current;
        return "inspect";
      });
      // The Inspect tools live in the panel, so a closed drawer opens for them.
      if (unifiedView) setPanelOpen(true);
      return;
    }
    setShellTab(tabBeforeInspect.current);
    if (unifiedView) setPanelOpen(false);
  }, [inspecting, unifiedView]);

  useEffect(() => {
    if (minimise) setRightCardExpanded(false);
  }, [minimise]);

  const toolPillRef = useRef<HTMLDivElement>(null);
  const wasInspectingRef = useRef(inspecting);
  const pendingFocusMoveRef = useRef(false);
  if (wasInspectingRef.current !== inspecting) {
    const root = rootRef.current;
    const active = root
      ? (root.getRootNode() as Document | ShadowRoot).activeElement
      : null;
    pendingFocusMoveRef.current = Boolean(root && active && root.contains(active));
  }
  useLayoutEffect(() => {
    if (wasInspectingRef.current === inspecting) return;
    if (inspecting && shellTab !== "inspect") return;
    wasInspectingRef.current = inspecting;
    if (!pendingFocusMoveRef.current) return;
    pendingFocusMoveRef.current = false;
    const root = rootRef.current;
    if (!root) return;
    const target = root.querySelector<HTMLElement>(
      inspecting ? '[aria-label="Exit Inspect"]' : '[role="radio"][aria-checked="true"]',
    );
    if (target) {
      target.focus({ preventScroll: true });
    } else {
      root.tabIndex = -1;
      root.focus({ preventScroll: true });
    }
  }, [inspecting, shellTab]);

  const syncEngineLayout = useCallback(() => {
    engineRef.current?.resize();
  }, []);

  const { isFullscreen, overlay, toggle } = useWidgetFullscreen(
    rootRef,
    syncEngineLayout,
  );

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onToggle = () => {
      void toggle();
    };
    el.addEventListener("landmarks-toggle-fullscreen", onToggle);
    return () => {
      el.removeEventListener("landmarks-toggle-fullscreen", onToggle);
    };
  }, [toggle]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth;
      setNarrow(width < NARROW_BREAKPOINT);
    });
    ro.observe(el);
    setNarrow(el.clientWidth < NARROW_BREAKPOINT);
    return () => ro.disconnect();
  }, []);

  // "[" / "]" toggle the pinned panel. Ignore key events aimed at text entry.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const editable =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        target?.isContentEditable ||
        Boolean(target?.closest?.("[contenteditable]"));
      if (editable) return;

      if ((e.key === "\\" || e.code === "Backslash") && e.shiftKey) {
        e.preventDefault();
        setMinimise((m) => !m);
        return;
      }

      if (e.key !== "[" && e.key !== "]") return;
      e.preventDefault();
      setPanelOpen((open) => !open);
    };
    el.addEventListener("keydown", onKeyDown);
    return () => el.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (isFullscreen && !wasFullscreenRef.current) {
      savedHeightRef.current = shellHeight;
    }
    if (!isFullscreen && wasFullscreenRef.current && savedHeightRef.current != null) {
      setShellHeight(savedHeightRef.current);
      savedHeightRef.current = null;
      syncEngineLayout();
    }
    wasFullscreenRef.current = isFullscreen;
  }, [isFullscreen, shellHeight, syncEngineLayout]);

  useEffect(() => {
    hostEl.style.width = "100%";
    hostEl.style.maxWidth = "100%";
    hostEl.style.minWidth = "0";
    hostEl.style.display = "block";
  }, [hostEl]);

  useEffect(() => {
    const host = plotHostRef.current;
    if (!host) return;
    const engine = mountEngine({ model: facade, host, inspectWindowUm, volumeComm, chunkCache, unifiedView });
    engineRef.current = engine;
    setEngine(engine);
    return () => {
      engine.destroy();
      engineRef.current = null;
      setEngine(null);
    };
    // Remount when Vite HMR replaces mountEngine (landmarks.js changes).
  }, [facade, mountEngine, inspectWindowUm, volumeComm, chunkCache, unifiedView]);

  const onResizePointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const maxH = Math.min(window.innerHeight * 0.9, MAX_HEIGHT);
      const start = {
        y: event.clientY,
        h: shellHeight,
        maxH,
      };
      const move = (ev: PointerEvent) => {
        setShellHeight(
          Math.round(
            Math.min(start.maxH, Math.max(MIN_HEIGHT, start.h + (ev.clientY - start.y))),
          ),
        );
        syncEngineLayout();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        syncEngineLayout();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [shellHeight, syncEngineLayout],
  );

  return (
    <WidgetPortalContext.Provider value={rootEl}>
    <div
      ref={rootRef}
      className={cn(
        "milume-widget landmarks relative min-w-0 w-full",
        dark && "dark landmarks--dark",
        !dark && "landmarks--light",
        narrow && "landmarks--narrow",
        isFullscreen && "landmarks--fs",
        overlay && "landmarks--overlay-fs",
        lm.show_rulers && "landmarks--rulers",
        // Docks and peek tabs float over the open cube (landmarks.css).
        cubeOpen && "landmarks--cube-open",
        inspectCube.closing && "landmarks--cube-exiting",
        minimise && "landmarks--minimise",
        !pointsHaveZ && "landmarks--no-z",
        lm._image_visible !== false &&
          Boolean(lm.volume?.image_url) &&
          "landmarks--image",
      )}
      data-rulers={lm.show_rulers ? "on" : "off"}
      onKeyDown={inspectCube.onKeyDown}
    >
      <div
        className="landmarks__body"
        style={isFullscreen ? undefined : { height: shellHeight }}
      >
        <LandmarkShell
          drawer={unifiedView}
          topBar={
            toolHasOptions(lm) ? (
              <ToolBar lm={lm} />
            ) : (
              <>
                <ObjectSummary lm={lm} />
                <SelectionToolbar lm={lm} engine={engine} />
              </>
            )
          }
          open={panelOpen}
          pinned={inspecting}
          onOpenChange={setPanelOpen}
          tab={shellTab}
          onTabChange={(next) => {
            if (next === "inspect") {
              lm.setMode("inspect");
            }
            setShellTab(next);
          }}
          minimiseChip={minimise && !rightCardExpanded}
          rail={
            <>
              <div
                className="landmarks__chrome-tools"
                onMouseDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
              >
                <div ref={toolPillRef}>
                  <Topbar
                    modes={ALL_MODES}
                    mode={lm.mode}
                    onMode={(mode) => {
                      if (mode !== lm.mode) return lm.setMode(mode);
                      // The drawer has no tabs: the Inspect tool is the way back to its page.
                      if (unifiedView && mode === "inspect") {
                        setShellTab("inspect");
                        setPanelOpen(true);
                      }
                    }}
                  />
                </div>
              </div>
              {unifiedView ? null : <SelectionToolbar lm={lm} engine={engine} />}
              <div
                className="landmarks__chrome-view"
                onMouseDown={(e) => e.stopPropagation()}
                onWheel={(e) => e.stopPropagation()}
              >
                <ViewCta
                  lm={lm}
                  minimise={minimise}
                  onToggleMinimise={() => setMinimise((m) => !m)}
                />
              </div>
            </>
          }
          layers={
            <LayersPanel
              displayLabel={unifiedView ? "Display" : undefined}
              lm={lm}
              engine={engine}
              snapshots={snapshots}
              snapshotVersion={snapshotVersion}
              stackZ={inspectCube.stackZ}
              onFocusEntry={inspectCube.focusEntry}
              minimise={minimise}
              grouping={grouping}
              onGroupingChange={setGrouping}
              pseudospaceOrder={pseudospaceOrder}
              onPseudospaceOrderChange={setPseudospaceOrder}
            />
          }
          explore={
            unifiedView ? <CellsPage lm={lm} engine={engine} /> :
            <ExploreTab
              lm={lm}
              engine={engine}
              minimise={minimise}
              rightCardExpanded={rightCardExpanded}
              onExpandRightCard={() => setRightCardExpanded(true)}
              showInfo={false}
            />
          }
          info={<InfoPanel lm={lm} engine={engine} embedded bare />}
          inspect={
            inspecting && hasVolume ? (
              <InspectTab
                settings={cube}
                patch={patchCube}
                labelsAvailable={Boolean(lm.volume?.cells)}
                cutRanges={inspectCube.cutRanges}
                onContrastCommit={inspectCube.onContrastCommit}
                onReset={inspectCube.resetAdjust}
                open={cubeOpen}
                sizeUm={lm.inspect_size_um || INSPECT_WINDOW_UM}
                load={toInspectLoad(cube.load, cube.loadError)}
                saved={isWindowSaved(lm)}
                canSave={lm.inspect_cx != null && lm.inspect_cy != null}
                onExit={inspectCube.exitInspect}
                onSave={inspectCube.save}
                slice={inspectCube.slice}
                onSlice={inspectCube.setSlice}
              />
            ) : inspecting ? (
              <InspectNoVolume onExit={inspectCube.exitInspect} />
            ) : (
              <p className="text-muted-foreground text-sm">Press I or pick Inspect on the rail.</p>
            )
          }
          footer={
            <>
              {!cubeOpen ? (
                <div
                  className="landmarks__chrome-minimap"
                  onMouseDown={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                >
                  <MinimapPanel lm={lm} engine={engine} dark={dark} embedded />
                </div>
              ) : null}
              {cubeOpen ? (
                <div
                  className="landmarks__chrome-minimap landmarks__chrome-minimap--inspect"
                  onMouseDown={(e) => e.stopPropagation()}
                  onWheel={(e) => e.stopPropagation()}
                >
                  <Suspense fallback={null}>
                    <InspectMinimapPanel
                      lm={lm}
                      engine={engine}
                      dark={dark}
                      volumeComm={volumeComm}
                      chunkCache={chunkCache}
                      volumeXY={
                        cube.bounds
                          ? { x: cube.bounds.volumeX, y: cube.bounds.volumeY }
                          : null
                      }
                      onPan={inspectCube.panWindow}
                      onPanEnd={inspectCube.panEnd}
                    />
                  </Suspense>
                </div>
              ) : null}
            </>
          }
          plotEdge={
            <div
              className="landmarks__chrome-map-controls"
              data-testid="map-controls"
              onMouseDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
            >
              {unifiedView ? (
                <ViewControls lm={lm} engine={engine} fullscreen={isFullscreen} onToggleFullscreen={toggle} />
              ) : (
                <>
                  <TooltipProvider delay={80}>
                    <div
                      className="landmarks__map-card landmarks__map-card--buttons"
                      role="toolbar"
                      aria-orientation="vertical"
                      aria-label="View controls"
                    >
                      <ZoomControls
                        onZoomIn={() => engineRef.current?.zoomBy(1)}
                        onZoomOut={() => engineRef.current?.zoomBy(-1)}
                        onReset={() => engineRef.current?.resetZoom()}
                      />
                      <FullscreenButton fullscreen={isFullscreen} onToggle={toggle} />
                    </div>
                  </TooltipProvider>
                  {pointsHaveZ ? (
                    <div className="landmarks__map-card landmarks__chrome-depth-rail">
                      <DepthRail lm={lm} />
                    </div>
                  ) : null}
                </>
              )}
            </div>
          }
          plot={
            <>
              <div className="landmarks__figure">
                <div className="landmarks__main landmarks__main--plot relative">
                  <div
                    ref={plotHostRef}
                    className="landmarks__plot-host relative min-h-0 flex-1 w-full h-full"
                  />
                  <PlotLoadIndicator bootstrap={plotBootstrap} />
                  <CanvasRulers lm={lm} engine={engine} />
                </div>
              </div>
              <div className="landmarks__chrome">
        {cubeOpen ? (
          <CubeImmersive
            lm={lm}
            settings={cube}
            patch={patchCube}
            cut={inspectCube.cut}
            dark={dark}
            coloring={coloring}
            cache={chunkCache}
            volumeComm={volumeComm}
            budgets={budgets}
            snapshots={snapshots}
            overlays={landmarkGeometry}
            onSnapshot={bumpSnapshotVersion}
            onPan={inspectCube.panWindow}
            onPanEnd={inspectCube.panEnd}
            onCutLive={inspectCube.onCutLive}
            onCutCommit={inspectCube.onCutCommit}
            onInspectCamera={(camera) => {
              facade.set("_inspect_camera", camera);
              facade.save_changes();
            }}
            labelAlpha={labelAlpha}
            meshLook={meshLook}
            slice={inspectCube.slice}
            onSlice={inspectCube.setSlice}
            mapAlign={mapAlign}
            closing={inspectCube.closing}
            onTiltClosed={inspectCube.onTiltClosed}
          />
        ) : null}

        <LandmarkCanvasMenu lm={lm} engine={engine} />
              </div>
            </>
          }
        />
        {isFullscreen ? null : (
          <button
            type="button"
            className="landmarks__resize"
            aria-label="Resize height"
            title="Resize height"
            onPointerDown={onResizePointerDown}
          />
        )}
      </div>
    </div>
    </WidgetPortalContext.Provider>
  );
}
