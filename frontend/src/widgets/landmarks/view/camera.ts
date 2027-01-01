/**
 * The unified view's camera: one stored `Camera`, every deck pose derived from it.
 *
 * U0 findings this module rests on (deck 9.2.11, fixture harness, Apple GPU):
 * - deck's OrbitViewport at rotationX -90, orbit axis Z, fovy 50 draws z = 0 like
 *   the engine's OrthographicView (flipY) at the same target and zoom: 98 of
 *   708k canvas pixels differ, by at most 1 of 255.
 * - That pose puts the eye at -z: x right, y down, depth into the screen. World
 *   z is depth into the tissue from its top face, so a brick's matrix mirrors z.
 * - Viv's XR3DLayer draws in that deck with a µm model matrix and the mirrored z.
 * - Bricks must draw back to front: in grid order, rays that cross a brick
 *   boundary composite the far brick over the near one (streaks along seams).
 */

/** The view's size in CSS pixels. */
export type Size = { width: number; height: number };

/** What the user controls. Pitch is not state: it follows from zoom (`ZOOM_POLICY`). */
export type Camera = {
  /** Map-plane focus (depth 0), µm. */
  x: number;
  y: number;
  /** log2(px per µm) at the focus. */
  zoom: number;
  /** The user's turn about the depth axis (degrees); flattens back to north-up as the policy flattens. */
  orbit: number;
  /** The user's pitch (degrees) in place of the policy's full tilt; absent: the policy's. */
  pitch?: number;
};

/** What deck renders (an OrbitView view state). Derived, never stored. */
export type Pose = {
  target: [number, number, number];
  zoom: number;
  /** -90 - pitch: -90 looks straight down, -125 is the iso view. */
  rotationX: number;
  rotationOrbit: number;
};

/**
 * One row of the zoom policy, keyed by the µm the shorter side of the view
 * spans (so a 4k monitor and a notebook cell change at the same tissue scale).
 * `volume` is how much the volume bricks show over the map (0..1).
 */
export type ZoomKeyframe = { spanUm: number; pitch: number; orbit: number; volume: number };
export type ZoomPolicy = readonly ZoomKeyframe[];

/**
 * Sorted by span, widest first. One fixed window for every dataset, a little
 * wider than the old Inspect window (300 µm): the volume fades in, flat, by
 * 400 µm across, then the camera pitches 35 degrees about the screen's x axis by
 * 250 µm and stays there. No orbit: north stays up, so the map never twists.
 * What the data can afford only sets the detail level (`levelFor`), never when
 * the view changes.
 */
export const ZOOM_POLICY: ZoomPolicy = [
  { spanUm: 450, pitch: 0, orbit: 0, volume: 0 },
  { spanUm: 400, pitch: 0, orbit: 0, volume: 1 },
  { spanUm: 250, pitch: 35, orbit: 0, volume: 1 },
];

/** No volume to tilt into (2D data, or the old Inspect owns the volume): always the flat map. */
export const FLAT_POLICY: ZoomPolicy = [];

export type Tilt = { pitch: number; orbit: number; volume: number };

const FLAT: Tilt = { pitch: 0, orbit: 0, volume: 0 };

/** Steepest pitch a user can pick: past it the top of the view looks over the map's edge into nothing. */
export const MAX_USER_PITCH = 60;

/** µm across the shorter side of the view at the focus. */
export function spanUm(c: Camera, size: Size): number {
  return Math.min(size.width, size.height) / 2 ** c.zoom;
}

/** The policy at one span: rows interpolated in log2(span), eased so the motion starts and stops softly. */
export function tiltFor(span: number, policy: ZoomPolicy = ZOOM_POLICY): Tilt {
  if (!policy.length) return FLAT;
  const row = ({ pitch, orbit, volume }: ZoomKeyframe): Tilt => ({ pitch, orbit, volume });
  const first = policy[0]!;
  const last = policy[policy.length - 1]!;
  if (span >= first.spanUm) return row(first);
  if (span <= last.spanUm) return row(last);
  const i = policy.findIndex((row) => row.spanUm < span);
  const a = policy[i - 1]!;
  const b = policy[i]!;
  const t = (Math.log2(a.spanUm) - Math.log2(span)) / (Math.log2(a.spanUm) - Math.log2(b.spanUm));
  const s = t * t * (3 - 2 * t);
  return {
    pitch: a.pitch + (b.pitch - a.pitch) * s,
    orbit: a.orbit + (b.orbit - a.orbit) * s,
    volume: a.volume + (b.volume - a.volume) * s,
  };
}

export function poseFor(c: Camera, size: Size, policy: ZoomPolicy = ZOOM_POLICY): Pose {
  const { pitch, orbit } = tiltFor(spanUm(c, size), policy);
  // How far the zoom is into the tilt, 0..1: the user's turn and pitch ease in and out with it.
  const into = pitch / Math.max(1, ...policy.map((row) => row.pitch));
  return {
    target: [c.x, c.y, 0],
    zoom: c.zoom,
    rotationX: -90 - (c.pitch === undefined ? pitch : c.pitch * into),
    rotationOrbit: orbit + c.orbit * into,
  };
}

/** Anything that unprojects a pixel at an explicit depth (deck's viewports do). */
export type Unprojector = { unproject(xyz: number[]): number[] };

/** Where the ray through pixel (px, py) meets the plane at world depth `z`: two points on the ray, then the plane. */
export function planeAt(vp: Unprojector, px: number, py: number, z = 0): [number, number] {
  const a = vp.unproject([px, py, 0]);
  const b = vp.unproject([px, py, 1]);
  const t = (z - a[2]!) / (b[2]! - a[2]!);
  return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t];
}

/** The map point (depth 0) under a pixel. */
export function groundAt(vp: Unprojector, px: number, py: number): [number, number] {
  return planeAt(vp, px, py, 0);
}

/**
 * The camera at `zoom` that keeps the map point under pixel `px` fixed, at any
 * pitch: the pose depends on zoom alone, and moving the focus along the map
 * plane moves every ray's map point by the same vector, so one correction is exact.
 */
export function zoomAbout(
  c: Camera,
  size: Size,
  zoom: number,
  px: readonly [number, number],
  viewportFor: (pose: Pose, size: Size) => Unprojector,
  policy: ZoomPolicy = ZOOM_POLICY,
): Camera {
  const [ax, ay] = groundAt(viewportFor(poseFor(c, size, policy), size), px[0], px[1]);
  const next = { ...c, zoom };
  const [bx, by] = groundAt(viewportFor(poseFor(next, size, policy), size), px[0], px[1]);
  return { ...next, x: next.x + ax - bx, y: next.y + ay - by };
}

/** µm box the view can see between depths `depth0` and `depth1` (the frustum's corner rays on both planes). */
export type Footprint = { x0: number; x1: number; y0: number; y1: number; depth0: number; depth1: number };

export function footprintOf(vp: Unprojector, size: Size, depth1 = 0, depth0 = 0): Footprint {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [px, py] of [[0, 0], [size.width, 0], [0, size.height], [size.width, size.height]] as const) {
    for (const z of depth1 > depth0 ? [depth0, depth1] : [depth0]) {
      const [x, y] = planeAt(vp, px, py, z);
      xs.push(x);
      ys.push(y);
    }
  }
  return {
    x0: Math.min(...xs),
    x1: Math.max(...xs),
    y0: Math.min(...ys),
    y1: Math.max(...ys),
    depth0,
    depth1,
  };
}
