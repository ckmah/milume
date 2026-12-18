import { projectPreModelToViewPixel } from "./cut-faces";

/** Opening Inspect eases from a top-down match of the placed square to this pitch. */
export const TILT_PITCH = 38;
/** Same orbit as the Iso preset. */
export const TILT_ORBIT = 45;
export const TILT_MS = 700;

const FOVY = 50;
const ALTITUDE = 0.5 / Math.tan(((FOVY / 2) * Math.PI) / 180);

export type ScreenSquare = { cx: number; cy: number; width: number; height: number };
export type AlignError = { dx: number; dy: number; dw: number; dh: number };
export type CameraPose = {
  rotationX: number;
  rotationOrbit: number;
  zoom: number;
  target: [number, number, number];
};

type Vec3 = [number, number, number];
type ViewSize = { width: number; height: number };

/** CSS `ease-out` is `cubic-bezier(0, 0, 0.58, 1)`. */
export function easeOutCss(t: number): number {
  const p1x = 0;
  const p1y = 0;
  const p2x = 0.58;
  const p2y = 1;
  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;
  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;
  const dxdu = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  let u = t;
  for (let i = 0; i < 8; i++) {
    const slope = dxdu(u);
    if (Math.abs(slope) < 1e-6) break;
    u = Math.min(1, Math.max(0, u - (sampleX(u) - t) / slope));
  }
  return sampleY(u);
}

export function motionSkipped(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as { __milumeSkipMotion?: boolean };
  if (w.__milumeSkipMotion) return true;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
}

/** Harness probe: hold the start or end pose instead of animating. */
export function tiltHold(): "start" | "end" | null {
  if (typeof window === "undefined") return null;
  const hold = (window as { __milumeHoldTilt?: string }).__milumeHoldTilt;
  return hold === "start" || hold === "end" ? hold : null;
}

/**
 * The placed square in the cube view's CSS pixels.
 * Map projection matches the engine: `2^zoom` CSS px per µm, y down.
 */
export function mapSquareInView(
  cube: { left: number; top: number },
  canvas: { left: number; top: number; width: number; height: number },
  map: { zoom: number; targetX: number; targetY: number; cx: number; cy: number; sizeUm: number },
): ScreenSquare {
  const k = 2 ** map.zoom;
  const sx = canvas.left + canvas.width / 2 + (map.cx - map.targetX) * k;
  const sy = canvas.top + canvas.height / 2 + (map.cy - map.targetY) * k;
  return {
    cx: sx - cube.left,
    cy: sy - cube.top,
    width: map.sizeUm * k,
    height: map.sizeUm * k,
  };
}

function zoomForFace(extent: number, pixels: number, near: number, viewHeight: number): number {
  const denom = extent * ALTITUDE + (pixels * near) / Math.max(viewHeight, 1);
  return Math.log2(Math.max((pixels * ALTITUDE) / Math.max(denom, 1e-6), 1e-6));
}

type Cam = { zoom: number; rotationX: number; rotationOrbit: number };

function projectCenter(
  size: Vec3,
  cam: Cam,
  target: Vec3,
  view: ViewSize,
): { x: number; y: number } {
  // The map square is the window's top face, half the stack nearer than the box centre.
  return projectPreModelToViewPixel([size[0] / 2, size[1] / 2, size[2]], cam, target, view);
}

/** Top-face width and height in CSS px (the XY footprint the map square is). */
export function footprintSize(size: Vec3, cam: Cam, target: Vec3, view: ViewSize): { width: number; height: number } {
  const topZ = size[2];
  const left = projectPreModelToViewPixel([0, size[1] / 2, topZ], cam, target, view);
  const right = projectPreModelToViewPixel([size[0], size[1] / 2, topZ], cam, target, view);
  const top = projectPreModelToViewPixel([size[0] / 2, 0, topZ], cam, target, view);
  const bottom = projectPreModelToViewPixel([size[0] / 2, size[1], topZ], cam, target, view);
  return {
    width: Math.hypot(right.x - left.x, right.y - left.y),
    height: Math.hypot(bottom.x - top.x, bottom.y - top.y),
  };
}

function solveTarget(size: Vec3, cam: Cam, square: ScreenSquare, view: ViewSize, seed: Vec3): Vec3 {
  let target = seed;
  for (let i = 0; i < 8; i++) {
    const p = projectCenter(size, cam, target, view);
    const ex = square.cx - p.x;
    const ey = square.cy - p.y;
    if (Math.abs(ex) < 0.15 && Math.abs(ey) < 0.15) break;
    const px = projectCenter(size, cam, [target[0] + 1, target[1], target[2]], view);
    const pz = projectCenter(size, cam, [target[0], target[1], target[2] + 1], view);
    const jx = px.x - p.x;
    const jy = px.y - p.y;
    const kx = pz.x - p.x;
    const ky = pz.y - p.y;
    const det = jx * ky - kx * jy;
    if (Math.abs(det) < 1e-6) break;
    target = [target[0] + (ex * ky - ey * kx) / det, target[1], target[2] + (jx * ey - jy * ex) / det];
  }
  return target;
}

export function aimOf(size: Vec3): Vec3 {
  return [size[0] / 2, size[2] / 2, -size[1] / 2];
}

/**
 * Top-down camera whose window centre and footprint match `square`.
 * `error` is CSS px (centre, then width and height).
 */
export function alignTopCamera(size: Vec3, square: ScreenSquare, view: ViewSize): { pose: CameraPose; error: AlignError } {
  const near = size[2] / 2;
  const zoom = Math.min(
    zoomForFace(size[0], square.width, near, view.height),
    zoomForFace(size[1], square.height, near, view.height),
  );
  const cam: Cam = { zoom, rotationX: 90, rotationOrbit: 0 };
  const target = solveTarget(size, cam, square, view, aimOf(size));
  const center = projectPreModelToViewPixel([size[0] / 2, size[1] / 2, size[2]], cam, target, view);
  const foot = footprintSize(size, cam, target, view);
  return {
    pose: { rotationX: 90, rotationOrbit: 0, zoom, target },
    error: {
      dx: square.cx - center.x,
      dy: square.cy - center.y,
      dw: foot.width - square.width,
      dh: foot.height - square.height,
    },
  };
}

/** End-frame target. Near a view edge, ease the window to the plot centre. */
export function endTarget(size: Vec3, square: ScreenSquare, view: ViewSize, zoom: number): Vec3 {
  const margin = 48;
  const nearEdge =
    square.cx < margin ||
    square.cy < margin ||
    square.cx > view.width - margin ||
    square.cy > view.height - margin;
  if (nearEdge) return aimOf(size);
  const cam: Cam = { zoom, rotationX: TILT_PITCH, rotationOrbit: TILT_ORBIT };
  return solveTarget(size, cam, square, view, aimOf(size));
}

export function lerpPose(a: CameraPose, b: CameraPose, t: number): CameraPose {
  const u = easeOutCss(t);
  return {
    rotationX: a.rotationX + (b.rotationX - a.rotationX) * u,
    rotationOrbit: a.rotationOrbit + (b.rotationOrbit - a.rotationOrbit) * u,
    zoom: a.zoom + (b.zoom - a.zoom) * u,
    target: [
      a.target[0] + (b.target[0] - a.target[0]) * u,
      a.target[1] + (b.target[1] - a.target[1]) * u,
      a.target[2] + (b.target[2] - a.target[2]) * u,
    ],
  };
}
