import { useEffect, useRef, useState } from "react";

import type { InspectTilt } from "./slice-state";
import {
  TILT_MS,
  TILT_ORBIT,
  TILT_PITCH,
  type AlignError,
  type CameraPose,
  alignTopCamera,
  endTarget,
  lerpPose,
  mapSquareInView,
  motionSkipped,
  tiltHold,
} from "./tilt-align";

export type MapAlign = {
  zoom: number;
  targetX: number;
  targetY: number;
  cx: number;
  cy: number;
  sizeUm: number;
};

const NO_ERROR: AlignError = { dx: 0, dy: 0, dw: 0, dh: 0 };

/**
 * Opening camera: top-down on the placed square, then pitch to {@link TILT_PITCH}.
 * Reduced motion (and the e2e motion skip) jumps to the end pose.
 * `data-align-*` is always the start-frame error, in CSS px.
 */
export function useInspectTilt({
  enabled,
  closing,
  size,
  view,
  map,
  onPhase,
  onClosed,
}: {
  enabled: boolean;
  closing: boolean;
  size: [number, number, number] | null;
  view: { width: number; height: number };
  map: MapAlign | null;
  onPhase?: (phase: InspectTilt) => void;
  onClosed?: () => void;
}): {
  phase: InspectTilt;
  pose: CameraPose | null;
  align: AlignError;
} {
  const [phase, setPhase] = useState<InspectTilt>(enabled ? "entering" : "open");
  const [pose, setPose] = useState<CameraPose | null>(null);
  const [align, setAlign] = useState<AlignError>(NO_ERROR);
  const ends = useRef<{ start: CameraPose; end: CameraPose } | null>(null);
  const started = useRef(false);
  const rafRef = useRef(0);
  const timerRef = useRef(0);
  const [layoutTick, setLayoutTick] = useState(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(rafRef.current);
      window.clearTimeout(timerRef.current);
    },
    [],
  );
  useEffect(() => {
    if (!enabled) {
      cancelAnimationFrame(rafRef.current);
      window.clearTimeout(timerRef.current);
    }
  }, [enabled]);
  const onPhaseRef = useRef(onPhase);
  const onClosedRef = useRef(onClosed);
  onPhaseRef.current = onPhase;
  onClosedRef.current = onClosed;

  useEffect(() => {
    if (!enabled || !size || !map || view.width < 8 || view.height < 8) return;
    if (started.current) return;
    const cube = document.querySelector(".landmarks__cube-immersive")?.getBoundingClientRect();
    const canvas = document.querySelector("canvas.landmarks__webgl")?.getBoundingClientRect();
    if (!cube || !canvas || cube.width < 8 || canvas.width < 8) {
      const raf = requestAnimationFrame(() => setLayoutTick((n) => n + 1));
      return () => cancelAnimationFrame(raf);
    }
    if (started.current) return;
    const square = mapSquareInView(cube, canvas, map);
    const aligned = alignTopCamera(size, square, view);
    const end: CameraPose = {
      rotationX: TILT_PITCH,
      rotationOrbit: TILT_ORBIT,
      zoom: aligned.pose.zoom,
      target: endTarget(size, square, view, aligned.pose.zoom),
    };
    ends.current = { start: aligned.pose, end };
    started.current = true;
    setAlign(aligned.error);
    const hold = tiltHold();
    if (hold === "start") {
      setPose(aligned.pose);
      setPhase("entering");
      onPhaseRef.current?.("entering");
      return;
    }
    if (motionSkipped() || hold === "end") {
      setPose(end);
      setPhase("open");
      onPhaseRef.current?.("open");
      return;
    }
    setPose(aligned.pose);
    setPhase("entering");
    onPhaseRef.current?.("entering");
    const t0 = performance.now();
    const finish = () => {
      cancelAnimationFrame(rafRef.current);
      window.clearTimeout(timerRef.current);
      setPose(end);
      setPhase("open");
      onPhaseRef.current?.("open");
    };
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / TILT_MS);
      if (t >= 1) {
        finish();
        return;
      }
      setPose(lerpPose(aligned.pose, end, t));
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    // A slow raymarch can starve animation frames. The tilt still ends on time.
    timerRef.current = window.setTimeout(finish, TILT_MS);
  }, [enabled, size, map, view.width, view.height, layoutTick]);

  useEffect(() => {
    if (!enabled || !closing) return;
    const pair = ends.current;
    if (!pair || motionSkipped() || tiltHold()) {
      setPhase("closed");
      onPhaseRef.current?.("closed");
      onClosedRef.current?.();
      return;
    }
    setPhase("exiting");
    onPhaseRef.current?.("exiting");
    const from = pose ?? pair.end;
    const t0 = performance.now();
    let raf = 0;
    let timer = 0;
    const finish = () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      setPose(pair.start);
      setPhase("closed");
      onPhaseRef.current?.("closed");
      onClosedRef.current?.();
    };
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / TILT_MS);
      if (t >= 1) {
        finish();
        return;
      }
      setPose(lerpPose(from, pair.start, t));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    timer = window.setTimeout(finish, TILT_MS);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
    // `pose` is the camera at the moment close begins.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing, enabled]);

  return { phase: enabled ? phase : "open", pose: enabled ? pose : null, align };
}
