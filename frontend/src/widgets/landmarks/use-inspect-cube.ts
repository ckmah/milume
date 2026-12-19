import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { DEFAULT_RENDER } from "@/widgets/volume-cube/palettes";
import type { CubeCut } from "@/widgets/volume-cube/VolumeCube";
import { EMPTY_SLICE, type InspectTilt, type SliceState } from "@/widgets/volume-cube/slice-state";
import { motionSkipped } from "@/widgets/volume-cube/motion-skip";

import {
  type CutWindow,
  OPEN_CUT,
  type RelativeCut,
  committedCut,
  cutWindow,
  shownCut,
  toRelativeCut,
} from "./cube-cut";
import { type EngineHandle, INSPECT_WINDOW_UM } from "./engine";
import type { AnyModel, LandmarkItem, SelectionItem } from "./helpers";
import { type CubeSettings, type CubeSettingsPatch, useCubeSettings } from "./use-cube-settings";
import type { LandmarksModel } from "./use-landmarks-model";

type Range = [number, number];

/** A section of the Inspect toolbar's panels, for its Reset: Adjust's Image and Labels, and Cross-section's cuts. */
export type AdjustSection = "image" | "labels" | "cuts";

/** An inspect Selection's window: centre and side (µm), and its cut (absolute µm, or `[]`). */
export type InspectWindow = { cx: number; cy: number; size_um: number; cut: number[] };

/** The square landmark's window when it was saved from Inspect (`size_um` and `cut`). */
export function inspectWindowOfLandmark(item: LandmarkItem | undefined): InspectWindow | null {
  if (!item || typeof item.size_um !== "number" || !item.vertices?.length) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const v of item.vertices) {
    const x = v[0] ?? 0;
    const y = v[1] ?? 0;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const cut = Array.isArray(item.cut) ? (item.cut as number[]) : [];
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, size_um: item.size_um, cut };
}

/** The entry's window when `sel` is a legacy inspect Selection. */
export function inspectWindowOf(sel: SelectionItem | undefined): InspectWindow | null {
  if (!sel || sel.type !== "inspect") return null;
  const w = sel.window as InspectWindow | undefined;
  return w && typeof w.cx === "number" && typeof w.cy === "number" ? w : null;
}

/** The live window is already a saved inspect landmark: nothing new to save. */
export function isWindowSaved(lm: LandmarksModel): boolean {
  return lm.landmarks.some((item) => {
    const w = inspectWindowOfLandmark(item);
    return w != null && w.cx === lm.inspect_cx && w.cy === lm.inspect_cy && w.size_um === lm.inspect_size_um;
  });
}

const DEFAULT_CONTRAST: Range = [0, 255];
const NO_ORIGIN: [number, number, number] = [0, 0, 0];
/** Commit the cut once the window has stopped moving for this long. */
const SETTLE_MS = 250;

export type InspectCube = {
  hasVolume: boolean;
  cube: CubeSettings;
  patchCube: (p: CubeSettingsPatch) => void;
  /** The cut the cube draws and the sliders show (absolute, inside the window). */
  cut: CubeCut;
  /** Slider ranges once the volume is open: the clamped window and the stack. */
  cutRanges: { x: Range; y: Range; z: Range } | null;
  /** The stack's Z extent (µm), kept after the cube closes; `null` until a cube first opens. */
  stackZ: Range | null;
  onCutLive: (cut: CubeCut) => void;
  onCutCommit: (cut: CubeCut) => void;
  /**
   * Esc in the widget's chrome while in Inspect (when the engine leaves it to
   * React): closes the cube and exits Inspect, like Exit.
   */
  onKeyDown: (e: React.KeyboardEvent) => void;
  /** Leave Inspect: close the cube and go back to the tool used before it. */
  exitInspect: () => void;
  /** Focus a saved inspect entry and restore its window and cut (a Selections row click). */
  focusEntry: (index: number) => void;
  /** Save the live window, with its cut, as an inspect Selection (the Inspect pill's Save). */
  save: () => void;
  /**
   * Back to defaults: one section (Image with its projection, or Labels), or
   * "all" of Adjust (Image and Labels). Open cuts are committed like a slider release.
   */
  resetAdjust: (section: AdjustSection | "all") => void;
  /**
   * Pan the live window by (dx, dy) µm, its centre clamped to the volume: moves
   * the map's square and `inspect_cx/cy` (saved at most every 40 ms); the cut
   * follows once the window settles, as after a drag on the map.
   */
  panWindow: (dxUm: number, dyUm: number) => void;
  /** The pan's release: save the final window. */
  panEnd: () => void;
  onContrastCommit: (limits: [number, number]) => void;
  slice: SliceState;
  setSlice: (next: SliceState) => void;
  tilt: InspectTilt;
  closing: boolean;
  onTiltClosed: () => void;
};

/**
 * The Inspect cube's state and its sync with the engine and `volume_cut`.
 *
 * The X/Y cut is kept relative to the inspect window, so moving the window
 * never needs a write to stay correct. `volume_cut` (absolute µm) is written on
 * slider release, and once after the user moves the window (when it settles);
 * never in answer to Python's own `volume_cut` or inspect writes.
 *
 * Inspect Selections are saved from the live window (the engine's
 * `saveInspect`) as fixed snapshots and listed as Selections rows: presses
 * only move the live window. Focusing one restores its window and cut and opens the dock; a
 * committed cut is also written into the focused entry while its window is
 * the live one; removing the last one closes the dock.
 */
export function useInspectCube(facade: AnyModel, lm: LandmarksModel, engine: EngineHandle | null): InspectCube {
  const hasVolume = Boolean(lm.volume?.image_url);
  const defaultContrast = lm.volume?.contrast_limits ?? DEFAULT_CONTRAST;
  const volumeCut = lm.volume_cut?.length === 6 ? (lm.volume_cut as CubeCut) : null;
  const preservedRelRef = useRef<RelativeCut | null>(null);
  const [cube, patchCubeInner] = useCubeSettings(
    defaultContrast,
    volumeCut ? { ...OPEN_CUT, z: [volumeCut[4], volumeCut[5]] } : OPEN_CUT,
    {
      preset:
        lm._inspect_preset === "top" ||
        lm._inspect_preset === "iso" ||
        lm._inspect_preset === "side" ||
        lm._inspect_preset === null
          ? lm._inspect_preset
          : "top",
      imageMode: lm._inspect_mode === "mip" ? "mip" : "additive",
      imageGamma: lm._inspect_gamma,
    },
  );
  const cubeOpenRef = useRef(cube.open);
  cubeOpenRef.current = cube.open;
  const patchCube = useCallback(
    (p: CubeSettingsPatch) => {
      if (p.open === false && cubeOpenRef.current && lm.inspect_cx != null && lm.inspect_cy != null) {
        const cut = facade.get("volume_cut");
        if (Array.isArray(cut) && cut.length === 6) {
          const origin = lm.volume?.origin_um ?? NO_ORIGIN;
          const bounds = cube.bounds;
          const volume = bounds
            ? { x: bounds.volumeX, y: bounds.volumeY, z: bounds.stackZ }
            : null;
          const win = cutWindow(
            lm.inspect_cx,
            lm.inspect_cy,
            lm.inspect_size_um || INSPECT_WINDOW_UM,
            { x: origin[2], y: origin[1] },
            volume,
          );
          preservedRelRef.current = toRelativeCut(cut as CubeCut, win);
        }
      }
      // Default open tilts in place. Leftover Top is the armed default, not a
      // request to skip the tilt. Iso and Side chosen before placing stay.
      const opening = p.open === true && !cubeOpenRef.current;
      const chosen = p.preset !== undefined ? p.preset : cube.preset;
      const opened = opening
        ? { ...p, preset: chosen === "iso" || chosen === "side" ? chosen : null }
        : p;
      if (opened.open === true && preservedRelRef.current != null && opened.cut === undefined) {
        patchCubeInner({ ...opened, cut: preservedRelRef.current });
        return;
      }
      patchCubeInner(opened);
    },
    [cube.bounds, cube.cut, cube.preset, facade, lm.inspect_cx, lm.inspect_cy, lm.inspect_size_um, lm.volume?.origin_um, patchCubeInner],
  );

  // Leaving Inspect goes back to the tool used before it.
  const prevModeRef = useRef("select");
  useEffect(() => {
    if (lm.mode !== "inspect") prevModeRef.current = lm.mode;
  }, [lm.mode]);
  const setMode = lm.setMode;
  const [slice, setSlice] = useState<SliceState>(EMPTY_SLICE);
  const [tilt, setTilt] = useState<InspectTilt>("closed");
  const [closing, setClosing] = useState(false);
  const finishExit = useCallback(() => {
    setClosing(false);
    setTilt("closed");
    setSlice(EMPTY_SLICE);
    patchCube({ open: false });
    setMode(prevModeRef.current === "inspect" ? "select" : prevModeRef.current);
  }, [setMode, patchCube]);
  const exitInspect = useCallback(() => {
    if (cube.open && !motionSkipped()) {
      setClosing(true);
      setTilt("exiting");
      return;
    }
    finishExit();
  }, [cube.open, finishExit]);
  const onTiltClosed = useCallback(() => {
    finishExit();
  }, [finishExit]);

  // The last user placement (engine events), consumed by the settle commit.
  const placedRef = useRef<{ x: number; y: number } | null>(null);
  // The cube's open state as last rendered: an Esc closes an open cube, and
  // only a later Esc (after that render) exits Inspect.
  const openRef = useRef(cube.open);
  openRef.current = cube.open;
  const exitRef = useRef(exitInspect);
  exitRef.current = exitInspect;
  useEffect(() => {
    if (!engine) return;
    return engine.subscribeInspect((e) => {
      // Placements remember where the user put the window (for the settle commit);
      // the release (end of the click or drag) and saves open the cube. One Esc
      // closes the cube and exits Inspect, like Exit, so Python's
      // `inspect_open` and the widget never disagree (#215). An Esc that ends a
      // press on the map (no cube open) only ends the press.
      if (e.type === "close") {
        if (e.press && !openRef.current) return;
        exitRef.current();
      } else if (!hasVolume) {
        return;
      } else if (e.type === "place") {
        placedRef.current = { x: e.x, y: e.y };
      } else if (e.type === "release" || e.type === "commit") {
        patchCube({ open: true });
      }
    });
  }, [engine, hasVolume, patchCube]);
  useEffect(() => {
    engine?.setInspectWindowVisible(cube.open);
    // A reopened cube reloads (Refining again); its cut ranges wait for the new
    // bounds. Move is a tool of the open cube only.
    if (!cube.open) patchCube({ move: false, bounds: null, load: "refining", loadError: "" });
  }, [engine, cube.open, patchCube]);

  const bounds = cube.bounds;
  const origin = lm.volume?.origin_um ?? NO_ORIGIN;
  const volume = useMemo(
    () => (bounds ? { x: bounds.volumeX, y: bounds.volumeY, z: bounds.stackZ } : null),
    [bounds],
  );
  const sizeUm = lm.inspect_size_um || INSPECT_WINDOW_UM;
  const win = useMemo((): CutWindow | null => {
    if (lm.inspect_cx == null || lm.inspect_cy == null) return null;
    return cutWindow(lm.inspect_cx, lm.inspect_cy, sizeUm, { x: origin[2], y: origin[1] }, volume);
  }, [lm.inspect_cx, lm.inspect_cy, sizeUm, origin, volume]);
  const cutZ0 = cube.cut.z[0];
  const cutZ1 = cube.cut.z[1];
  const cut = useMemo((): CubeCut => {
    if (!win) return [-Infinity, Infinity, -Infinity, Infinity, cutZ0, cutZ1];
    return shownCut(cube.cut, win, volume?.z ?? null);
  }, [win, cube.cut, volume, cutZ0, cutZ1]);
  const cutRanges = win && volume ? { x: win.x, y: win.y, z: volume.z } : null;
  // The stack's Z extent outlives the open cube (`bounds` resets on close), so a
  // saved entry's cut can be told apart from the whole depth.
  const [stackZ, setStackZ] = useState<Range | null>(null);
  const z0 = bounds?.stackZ[0];
  const z1 = bounds?.stackZ[1];
  useEffect(() => {
    if (z0 != null && z1 != null) setStackZ((prev) => (prev && prev[0] === z0 && prev[1] === z1 ? prev : [z0, z1]));
  }, [z0, z1]);

  const cx = lm.inspect_cx;
  const cy = lm.inspect_cy;
  const volumeBounds = bounds ? { volumeX: bounds.volumeX, volumeY: bounds.volumeY } : null;
  const latest = useRef({ rel: cube.cut, win, volume, cx, cy, volumeBounds });
  latest.current = { rel: cube.cut, win, volume, cx, cy, volumeBounds };

  // Python's `inspect_cx/cy` move the live window: the map's square follows
  // (no events, no save). The engine sets the model from its own window, so
  // the widget's own moves already match and do nothing here.
  useEffect(() => {
    if (!engine || cx == null || cy == null) return;
    // A pan writes the model before the next save. A cached React snapshot can
    // still hold the last saved centre; do not snap the live window back to it.
    if (facade.get("inspect_cx") !== cx || facade.get("inspect_cy") !== cy) return;
    const placed = engine.getInspectOverlay().placed;
    if (placed && placed[0] === cx && placed[1] === cy) return;
    // Not a user placement: nothing to settle.
    placedRef.current = null;
    engine.moveInspectWindow(cx, cy);
  }, [engine, cx, cy, facade]);

  // `inspect_open` mirrors the cube. The widget writes it when the cube opens
  // or closes (a release, Esc, Exit, leaving Inspect: all read as closed).
  // Python's `True` opens the cube at `inspect_cx/cy` (entering Inspect); its
  // `False` exits Inspect like Exit, since in Inspect only the cube matters. A
  // request the widget cannot honour (no 3D image, no window) is written back
  // as closed. One Esc closes the cube and exits Inspect, so the widget and
  // Python never disagree; the effect below never answers that write.
  const shownOpenRef = useRef(cube.open);
  useEffect(() => {
    if (shownOpenRef.current === cube.open) return;
    shownOpenRef.current = cube.open;
    if (Boolean(facade.get("inspect_open")) === cube.open) return;
    facade.set("inspect_open", cube.open);
    facade.save_changes();
  }, [facade, cube.open]);
  const wantOpen = Boolean(lm.inspect_open);
  useEffect(() => {
    if (!engine) return;
    // The model's value now, not this render's: a write in the same commit wins.
    const want = Boolean(facade.get("inspect_open"));
    if (want === cubeOpenRef.current) return;
    if (!want) {
      // Python closed an open cube: leave Inspect, back to the tool used before it.
      exitRef.current();
      return;
    }
    const x = facade.get("inspect_cx") as number | null;
    const y = facade.get("inspect_cy") as number | null;
    if (!hasVolume || x == null || y == null) {
      facade.set("inspect_open", false);
      facade.save_changes();
      return;
    }
    const placed = engine.getInspectOverlay().placed;
    if (!placed || placed[0] !== x || placed[1] !== y) {
      placedRef.current = null;
      engine.moveInspectWindow(x, y);
    }
    if (lm.mode !== "inspect") setMode("inspect");
    patchCube({ open: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, wantOpen, hasVolume]);

  // The last value this widget wrote, so its echo is not adopted as Python's.
  const writtenRef = useRef<string | null>(null);
  // Each committed cut also goes into the focused inspect entry's `window.cut`,
  // in the same save, while that entry is the live window (a snapshot elsewhere
  // keeps its cut). Only that entry's `window` changes, never its members.
  const write = useCallback(
    (next: CubeCut) => {
      const key = next.join(",");
      const current = facade.get("volume_cut");
      const cutChanged = !(Array.isArray(current) && current.join(",") === key);
      const marks = (facade.get("landmarks") as LandmarkItem[] | null) ?? [];
      const index = facade.get("selected_kind") === "landmark" ? Number(facade.get("selected_index")) : -1;
      const entry = inspectWindowOfLandmark(index >= 0 && index < marks.length ? marks[index] : undefined);
      const live =
        entry != null &&
        entry.cx === facade.get("inspect_cx") &&
        entry.cy === facade.get("inspect_cy") &&
        entry.size_um === facade.get("inspect_size_um");
      const entryChanged = live && (entry.cut ?? []).join(",") !== key;
      if (!cutChanged && !entryChanged) return;
      if (cutChanged) {
        writtenRef.current = key;
        facade.set("volume_cut", next);
      }
      if (entryChanged) {
        facade.set(
          "landmarks",
          marks.map((item, i) => (i === index ? { ...item, cut: [...next] } : item)),
        );
      }
      facade.save_changes();
    },
    [facade],
  );

  // Python's cut (on load or set later) is adopted against the window; X/Y wait
  // for the volume extent, which decides whether an edge is open.
  const volumeCutKey = volumeCut?.join(",") ?? "";
  const pendingRef = useRef<CubeCut | "open" | null>(volumeCut ?? "open");
  const adoptPendingRef = useRef(true);
  useEffect(() => {
    if (volumeCutKey === writtenRef.current) writtenRef.current = null;
    else {
      pendingRef.current = volumeCut ?? "open";
      adoptPendingRef.current = true;
      preservedRelRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volumeCutKey]);
  useEffect(() => {
    const p = pendingRef.current;
    if (p == null) return;
    const rel = cube.cut;
    const openXY = rel.x[0] === null && rel.x[1] === null && rel.y[0] === null && rel.y[1] === null;
    if (!openXY && win && volume && p !== "open" && Array.isArray(p)) {
      const committed = committedCut(rel, win, volume).join(",");
      const pending = p.join(",");
      if (committed === pending) {
        pendingRef.current = null;
        adoptPendingRef.current = false;
        return;
      }
      // Stale absolute cut after a map move: keep the relative cut until settle writes.
      if (!adoptPendingRef.current) return;
    }
    if (p === "open") {
      pendingRef.current = null;
      adoptPendingRef.current = false;
      patchCube({ cut: OPEN_CUT });
    } else if (win && volume) {
      pendingRef.current = null;
      adoptPendingRef.current = false;
      patchCube({ cut: toRelativeCut(p, win) });
    } else if (cube.cut.z[0] !== p[4] || cube.cut.z[1] !== p[5]) {
      patchCube({ cut: { ...cube.cut, z: [p[4], p[5]] } });
    }
  });

  // Focusing an inspect entry opens the dock and, when its window is not the
  // current one, restores it: the engine moves the square (no events), and the
  // entry's cut is adopted as a Python-set cut. Keyed on the entry and its
  // window, not `inspect_cx/cy`, so a press that moves the live window away
  // from the focused entry never snaps it back; after a save the entry equals
  // the window, so nothing happens. A row click on the focused entry restores
  // it again (`restoreTick`).
  const [restoreTick, requestRestore] = useReducer((n: number) => n + 1, 0);
  const focused = lm.selected_kind === "landmark" ? lm.landmarks[lm.selected_index] : undefined;
  const focusedWin = inspectWindowOfLandmark(focused);
  const focusedId = focusedWin ? String(focused?.id ?? "") : null;
  const focusedIdRef = useRef<string | null>(null);
  useEffect(() => {
    const newlyFocused = focusedId !== focusedIdRef.current;
    focusedIdRef.current = focusedId;
    if (!engine || !hasVolume || !focusedWin) return;
    const w = focusedWin;
    const moved = w.cx !== lm.inspect_cx || w.cy !== lm.inspect_cy || w.size_um !== lm.inspect_size_um;
    if (moved) {
      // Not a user placement: nothing to settle.
      placedRef.current = null;
      engine.setInspectWindow(w.cx, w.cy, w.size_um);
      if (w.cut?.length === 6) {
        const restored = [...w.cut] as CubeCut;
        // Adopted against the restored window even when `volume_cut` already holds it.
        pendingRef.current = restored;
        const current = facade.get("volume_cut");
        if (!(Array.isArray(current) && current.join(",") === restored.join(","))) {
          facade.set("volume_cut", restored);
          facade.save_changes();
        }
      }
    }
    if (moved || newlyFocused) {
      // The cube only exists in Inspect: focusing a saved window from outside it enters Inspect.
      if (lm.mode !== "inspect") setMode("inspect");
      patchCube({ open: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, hasVolume, focusedId, focusedWin?.cx, focusedWin?.cy, focusedWin?.size_um, restoreTick]);

  // The dock closes when the last inspect entry goes (deleted anywhere). Only on
  // that transition: a window with no inspect entries (e.g. set from Python)
  // stays open.
  const inspectCount = lm.landmarks.filter((item) => typeof item.size_um === "number").length;
  const inspectCountRef = useRef(inspectCount);
  useEffect(() => {
    const before = inspectCountRef.current;
    inspectCountRef.current = inspectCount;
    if (before > 0 && inspectCount === 0) patchCube({ open: false });
  }, [inspectCount, patchCube]);

  // After the user moves the window, write the cut in its new place once. Only
  // while the window is where the user placed it: a move from Python (no
  // placement) cancels the pending write, so it never answers Python's write.
  const winKey = win ? `${win.x.join(",")},${win.y.join(",")}` : "";
  useEffect(() => {
    if (!cube.open || !volume || !atPlacement(placedRef.current, cx, cy)) return;
    const id = setTimeout(() => {
      const { rel, win: w, volume: v, cx: x, cy: y } = latest.current;
      if (!w || !v || !atPlacement(placedRef.current, x, y)) return;
      placedRef.current = null;
      const relForCommit = preservedRelRef.current ?? rel;
      preservedRelRef.current = null;
      write(committedCut(relForCommit, w, v));
    }, SETTLE_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [winKey, cx, cy, cube.open, Boolean(volume), write]);

  const onCutLive = useCallback(
    (next: CubeCut) => {
      const w = latest.current.win;
      if (w) patchCube({ cut: toRelativeCut(next, w) });
    },
    [patchCube],
  );
  const onCutCommit = useCallback(
    (next: CubeCut) => {
      const { win: w, volume: v } = latest.current;
      if (!w || !v) return;
      const rel = toRelativeCut(next, w);
      patchCube({ cut: rel });
      write(committedCut(rel, w, v));
    },
    [patchCube, write],
  );

  const mode = lm.mode;
  const open = cube.open;
  // The cube belongs to Inspect: it covers the map, so leaving Inspect closes it
  // (on the transition only; a later click in Inspect opens it again).
  const modeRef = useRef(mode);
  useEffect(() => {
    const was = modeRef.current;
    modeRef.current = mode;
    if (was === "inspect" && mode !== "inspect" && open) patchCube({ open: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, patchCube]);
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "Escape" || mode !== "inspect") return;
      const target = e.target as Element | null;
      // Esc in an open menu, or an open panel of the bar (Adjust, Cross-section:
      // each closes itself), only closes that — never the cube.
      if (target?.closest?.('[role="menu"], [data-inspect-panel-group]')) return;
      // One Esc closes the cube and exits Inspect, like Exit. With no cube open,
      // Esc in a text field only leaves the field.
      if (open || !target?.closest?.('input, textarea, [contenteditable="true"], [role="combobox"]')) exitInspect();
    },
    [mode, open, exitInspect],
  );

  const select = lm.select;
  const focusEntry = useCallback(
    (index: number) => {
      select("landmark", index);
      requestRestore();
    },
    [select],
  );

  // Save stores `volume_cut`, which after a move is only written once the window
  // settles: write the live window's cut first, so the entry holds its own cut.
  // The window is read from the model, which the engine sets before any render.
  const save = useCallback(() => {
    if (!engine?.saveInspect) return;
    const x = facade.get("inspect_cx") as number | null;
    const y = facade.get("inspect_cy") as number | null;
    if (x == null || y == null) return;
    const size = (facade.get("inspect_size_um") as number) || INSPECT_WINDOW_UM;
    engine.setInspectWindow(x, y, size);
    // The window from the model, not the last render's: a Save in the same task
    // as a move must store the cut in the moved window.
    const { rel, volume: v } = latest.current;
    const w = v ? cutWindow(x, y, size, { x: origin[2], y: origin[1] }, v) : null;
    if (v && w) {
      placedRef.current = null;
      try {
        write(committedCut(rel, w, v));
      } catch {
        // Still save the window; cut sync is best-effort before the engine snapshot.
      }
    }
    engine.saveInspect();
  }, [engine, facade, write, origin]);

  const panSavedAt = useRef(0);
  const panWindow = useCallback(
    (dxUm: number, dyUm: number) => {
      if (!engine) return;
      const x0 = facade.get("inspect_cx") as number | null;
      const y0 = facade.get("inspect_cy") as number | null;
      if (x0 == null || y0 == null) return;
      const b = latest.current.volumeBounds;
      const clamp = (v: number, [lo, hi]: Range) => Math.max(lo, Math.min(hi, v));
      const nx = b ? clamp(x0 + dxUm, b.volumeX) : x0 + dxUm;
      const ny = b ? clamp(y0 + dyUm, b.volumeY) : y0 + dyUm;
      if (nx === x0 && ny === y0) return;
      // A pan is a user placement: the settle commit then writes the cut once it stops.
      placedRef.current = { x: nx, y: ny };
      engine.moveInspectWindow(nx, ny);
      const now = performance.now();
      if (now - panSavedAt.current > 40) {
        panSavedAt.current = now;
        facade.save_changes();
      }
    },
    [engine, facade],
  );
  const panEnd = useCallback(() => {
    panSavedAt.current = performance.now();
    facade.save_changes();
  }, [facade]);

  const openedContrastRef = useRef<[number, number] | null>(null);
  const volContrast = lm.volume?.contrast_limits;
  if (!openedContrastRef.current && volContrast) {
    openedContrastRef.current = [volContrast[0], volContrast[1]];
  }
  const contrastLo = openedContrastRef.current?.[0] ?? defaultContrast[0];
  const contrastHi = openedContrastRef.current?.[1] ?? defaultContrast[1];
  const onContrastCommit = useCallback(
    (limits: [number, number]) => {
      const rows = facade.get("_image_channels") as unknown[] | undefined;
      if (Array.isArray(rows) && rows.length) return;
      const vol = { ...(facade.get("volume") as Record<string, unknown> | undefined) };
      const prev = vol.contrast_limits as [number, number] | undefined;
      if (prev && prev[0] === limits[0] && prev[1] === limits[1]) return;
      vol.contrast_limits = [limits[0], limits[1]];
      facade.set("volume", vol);
      facade.save_changes();
    },
    [facade],
  );
  const resetAdjust = useCallback(
    (section: AdjustSection | "all") => {
      const all = section === "all";
      if (all || section === "image") {
        const contrast: [number, number] = [contrastLo, contrastHi];
        patchCube({
          imageMode: "additive",
          contrast,
          render: { imageAlpha: DEFAULT_RENDER.imageAlpha, imageGamma: DEFAULT_RENDER.imageGamma },
        });
        onContrastCommit(contrast);
      }
      if (all || section === "labels") {
        patchCube({ render: { cellAlpha: DEFAULT_RENDER.cellAlpha } });
      }
      if (section === "cuts") {
        patchCube({ cut: OPEN_CUT });
        setSlice(EMPTY_SLICE);
        const { win: w, volume: v } = latest.current;
        if (w && v) write(committedCut(OPEN_CUT, w, v));
      }
    },
    [patchCube, write, contrastLo, contrastHi, onContrastCommit],
  );

  const applyingInspect = useRef(false);
  const inspectAdopted = useRef(false);
  const cubeRef = useRef(cube);
  cubeRef.current = cube;

  // Python / notebook inspect 3D fields. Chrome writes them back on change.
  useEffect(() => {
    const preset = lm._inspect_preset;
    const mode = lm._inspect_mode;
    const gamma = lm._inspect_gamma;
    const current = cubeRef.current;
    const next: CubeSettingsPatch = {};
    if (preset === "top" || preset === "iso" || preset === "side" || preset === null) {
      if (current.preset !== preset) next.preset = preset;
    }
    if (mode === "additive" || mode === "mip") {
      if (current.imageMode !== mode) next.imageMode = mode;
    }
    if (typeof gamma === "number" && Number.isFinite(gamma) && current.render.imageGamma !== gamma) {
      next.render = { imageGamma: gamma };
    }
    if (!Object.keys(next).length) {
      inspectAdopted.current = true;
      return;
    }
    applyingInspect.current = true;
    patchCubeInner(next);
  }, [lm._inspect_preset, lm._inspect_mode, lm._inspect_gamma, patchCubeInner]);

  useEffect(() => {
    if (applyingInspect.current) {
      applyingInspect.current = false;
      return;
    }
    if (!inspectAdopted.current) return;
    const preset = cube.preset;
    const mode = cube.imageMode;
    const gamma = cube.render.imageGamma;
    let dirty = false;
    if (facade.get("_inspect_preset") !== preset) {
      facade.set("_inspect_preset", preset);
      dirty = true;
    }
    if (facade.get("_inspect_mode") !== mode) {
      facade.set("_inspect_mode", mode);
      dirty = true;
    }
    if (facade.get("_inspect_gamma") !== gamma) {
      facade.set("_inspect_gamma", gamma);
      dirty = true;
    }
    if (dirty) facade.save_changes();
  }, [facade, cube.preset, cube.imageMode, cube.render.imageGamma]);

  return {
    hasVolume,
    cube,
    patchCube,
    cut,
    cutRanges,
    stackZ,
    onCutLive,
    onCutCommit,
    onKeyDown,
    exitInspect,
    focusEntry,
    save,
    resetAdjust,
    panWindow,
    panEnd,
    onContrastCommit,
    slice,
    setSlice,
    tilt,
    closing,
    onTiltClosed,
  };
}

/** Whether the window centre is the user's last placement (the model echoes it exactly). */
function atPlacement(placed: { x: number; y: number } | null, cx: number | null, cy: number | null): boolean {
  return placed != null && cx === placed.x && cy === placed.y;
}
