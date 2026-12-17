import { useEffect, useRef } from "react";

import type { EngineHandle } from "./engine";
import type { AnyModel } from "./helpers";
import type { ShellTab } from "./chrome/shell";
import { SHELL_TABS } from "./chrome/shell";

type MapCamera = { target: [number, number]; zoom: number };

function isShellTab(value: unknown): value is ShellTab {
  return typeof value === "string" && (SHELL_TABS as readonly string[]).includes(value);
}

function readMapCamera(model: AnyModel): MapCamera | null {
  const raw = model.get("_map_camera");
  if (!raw || typeof raw !== "object") return null;
  const camera = raw as { target?: unknown; zoom?: unknown };
  if (!Array.isArray(camera.target) || camera.target.length < 2) return null;
  const x = Number(camera.target[0]);
  const y = Number(camera.target[1]);
  const zoom = Number(camera.zoom);
  if (![x, y, zoom].every(Number.isFinite)) return null;
  return { target: [x, y], zoom };
}

function camerasClose(a: MapCamera, b: MapCamera): boolean {
  return (
    Math.abs(a.target[0] - b.target[0]) < 1e-6 &&
    Math.abs(a.target[1] - b.target[1]) < 1e-6 &&
    Math.abs(a.zoom - b.zoom) < 1e-6
  );
}

/** Keep the 2D camera and the panel tab in sync with Python. */
export function useHeadlessStateSync(
  model: AnyModel,
  engine: EngineHandle | null,
  shellTab: ShellTab,
  setShellTab: (tab: ShellTab) => void,
): void {
  const writingCamera = useRef(false);
  const applyingTab = useRef(false);
  const shellTabRef = useRef(shellTab);
  shellTabRef.current = shellTab;

  useEffect(() => {
    const apply = () => {
      const next = model.get("_shell_tab");
      if (!isShellTab(next) || next === shellTabRef.current) return;
      applyingTab.current = true;
      setShellTab(next);
    };
    apply();
    model.on("change:_shell_tab", apply);
    return () => model.off?.("change:_shell_tab", apply);
  }, [model, setShellTab]);

  useEffect(() => {
    if (applyingTab.current) {
      applyingTab.current = false;
      return;
    }
    if (model.get("_shell_tab") === shellTab) return;
    model.set("_shell_tab", shellTab);
    model.save_changes();
  }, [model, shellTab]);

  useEffect(() => {
    if (!engine) return;
    const apply = () => {
      const camera = readMapCamera(model);
      if (!camera) return;
      const current = engine.getViewState();
      const live: MapCamera | null =
        current?.target && Number.isFinite(current.zoom)
          ? { target: [Number(current.target[0]), Number(current.target[1])], zoom: Number(current.zoom) }
          : null;
      if (live && camerasClose(live, camera)) return;
      writingCamera.current = true;
      engine.setViewState({ target: [camera.target[0], camera.target[1], 0], zoom: camera.zoom });
      writingCamera.current = false;
    };
    apply();
    model.on("change:_map_camera", apply);
    return () => model.off?.("change:_map_camera", apply);
  }, [engine, model]);

  useEffect(() => {
    if (!engine) return;
    let timer: number | null = null;
    const publish = (viewState: Record<string, unknown>) => {
      if (writingCamera.current) return;
      const target = viewState.target;
      const zoom = Number(viewState.zoom);
      if (!Array.isArray(target) || target.length < 2 || !Number.isFinite(zoom)) return;
      const next: MapCamera = {
        target: [Number(target[0]), Number(target[1])],
        zoom,
      };
      const current = readMapCamera(model);
      if (current && camerasClose(current, next)) return;
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        model.set("_map_camera", next);
        model.save_changes();
      }, 80);
    };
    const unsub = engine.subscribeViewState(publish);
    return () => {
      unsub();
      if (timer != null) window.clearTimeout(timer);
    };
  }, [engine, model]);
}
