/** Internal oblique slices. Public `inspect.cut` stays an axis-aligned box. */

export type ClipMode = "intersect" | "cutaway";

export type ClipPlane = {
  id: string;
  /** Unit normal. Samples with `dot(n, p) <= d` stay, `p` in absolute µm. */
  n: [number, number, number];
  d: number;
  visible: boolean;
};

export type SliceState = {
  planes: ClipPlane[];
  selectedId: string | null;
  mode: ClipMode;
  snapAxes: boolean;
  hoverId: string | null;
};

export type InspectTilt = "closed" | "entering" | "open" | "exiting";

export type SlicePreset = "single" | "slab" | "corner" | "wedge";

export type Range = [number, number];

export type SliceBounds = { x: Range; y: Range; z: Range };

/** Wide fade outside the full-opacity core, as a fraction of each axis. */
export const VIGNETTE_BAND = 0.32;

export const EMPTY_SLICE: SliceState = {
  planes: [],
  selectedId: null,
  mode: "intersect",
  snapAxes: false,
  hoverId: null,
};

const AXES: [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

let planeSeq = 1;

function nextId(): string {
  planeSeq += 1;
  return `p${planeSeq}`;
}

export function normalize3(n: [number, number, number]): [number, number, number] {
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

export function snapNormal(n: [number, number, number]): [number, number, number] {
  let best = AXES[0]!;
  let bestD = -Infinity;
  for (const axis of AXES) {
    const d = axis[0] * n[0] + axis[1] * n[1] + axis[2] * n[2];
    if (d > bestD) {
      bestD = d;
      best = axis;
    }
  }
  return [best[0], best[1], best[2]];
}

function mid(r: Range): number {
  return (r[0] + r[1]) / 2;
}

function span(r: Range): number {
  return r[1] - r[0];
}

export function planesForPreset(
  preset: SlicePreset,
  bounds: SliceBounds,
): { planes: ClipPlane[]; mode: ClipMode } {
  if (preset === "single") {
    return {
      mode: "intersect",
      planes: [{ id: nextId(), n: [1, 0, 0], d: mid(bounds.x), visible: true }],
    };
  }
  if (preset === "slab") {
    const z = mid(bounds.z);
    const half = Math.max(span(bounds.z) * 0.22, 1);
    return {
      mode: "intersect",
      planes: [
        { id: nextId(), n: [0, 0, 1], d: z + half, visible: true },
        { id: nextId(), n: [0, 0, -1], d: -(z - half), visible: true },
      ],
    };
  }
  if (preset === "corner") {
    return {
      mode: "cutaway",
      planes: [
        { id: nextId(), n: [1, 0, 0], d: bounds.x[0] + span(bounds.x) * 0.62, visible: true },
        { id: nextId(), n: [0, 1, 0], d: bounds.y[0] + span(bounds.y) * 0.62, visible: true },
      ],
    };
  }
  return {
    mode: "intersect",
    planes: [
      { id: nextId(), n: [1, 0, 0], d: bounds.x[0] + span(bounds.x) * 0.72, visible: true },
      { id: nextId(), n: [0, 1, 0], d: bounds.y[0] + span(bounds.y) * 0.72, visible: true },
      { id: nextId(), n: [0, 0, 1], d: bounds.z[0] + span(bounds.z) * 0.72, visible: true },
    ],
  };
}

export function applyPreset(state: SliceState, preset: SlicePreset, bounds: SliceBounds): SliceState {
  const next = planesForPreset(preset, bounds);
  return {
    ...state,
    planes: next.planes,
    mode: next.mode,
    selectedId: next.planes[0]?.id ?? null,
    hoverId: null,
  };
}

export function addPlane(state: SliceState, bounds: SliceBounds): SliceState {
  if (state.planes.length >= 6) return state;
  const plane: ClipPlane = { id: nextId(), n: [0, 0, 1], d: mid(bounds.z), visible: true };
  return { ...state, planes: [...state.planes, plane], selectedId: plane.id };
}

export function flipPlane(plane: ClipPlane): ClipPlane {
  return { ...plane, n: [-plane.n[0], -plane.n[1], -plane.n[2]], d: -plane.d };
}

/** Move the boundary along the normal. `deltaUm` is added to `d`. */
export function pushPlane(plane: ClipPlane, deltaUm: number): ClipPlane {
  return { ...plane, d: plane.d + deltaUm };
}

function rodrigues(n: [number, number, number], axis: [number, number, number], angle: number): [number, number, number] {
  const [x, y, z] = n;
  const [kx, ky, kz] = normalize3(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dot = kx * x + ky * y + kz * z;
  return [
    x * c + (ky * z - kz * y) * s + kx * dot * (1 - c),
    y * c + (kz * x - kx * z) * s + ky * dot * (1 - c),
    z * c + (kx * y - ky * x) * s + kz * dot * (1 - c),
  ];
}

/** Tilt the normal. `pivot` (absolute µm) stays on the plane. `snap` locks to an axis. */
export function tiltPlane(
  plane: ClipPlane,
  axis: [number, number, number],
  angle: number,
  snap: boolean,
  pivot?: [number, number, number],
): ClipPlane {
  const n = normalize3(rodrigues(plane.n, axis, angle));
  const sn = snap ? snapNormal(n) : n;
  const point = pivot ?? [plane.n[0] * plane.d, plane.n[1] * plane.d, plane.n[2] * plane.d];
  const d = sn[0] * point[0] + sn[1] * point[1] + sn[2] * point[2];
  return { ...plane, n: sn, d };
}

export function selectedPlane(state: SliceState): ClipPlane | null {
  return state.planes.find((plane) => plane.id === state.selectedId) ?? null;
}

export function mapPlane(state: SliceState, id: string, fn: (plane: ClipPlane) => ClipPlane): SliceState {
  return { ...state, planes: state.planes.map((plane) => (plane.id === id ? fn(plane) : plane)) };
}

const ZERO4: [number, number, number, number] = [0, 0, 0, 0];

/**
 * Planes in the ray's 0–1 box. Y is flipped to match Viv's texture rows.
 * `dot(n, q) <= d` keeps the sample.
 */
export function planesToShader(
  planes: readonly ClipPlane[],
  winX: Range,
  winY: Range,
  stackZ: Range,
): { count: number; packed: [number, number, number, number][] } {
  const sx = winX[1] - winX[0] || 1;
  const sy = winY[1] - winY[0] || 1;
  const sz = stackZ[1] - stackZ[0] || 1;
  const packed: [number, number, number, number][] = [];
  for (const plane of planes) {
    if (!plane.visible || packed.length >= 6) continue;
    const nx = plane.n[0] * sx;
    const ny = -plane.n[1] * sy;
    const nz = plane.n[2] * sz;
    const constant = plane.n[0] * winX[0] + plane.n[1] * winY[1] + plane.n[2] * stackZ[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    packed.push([nx / len, ny / len, nz / len, (plane.d - constant) / len]);
  }
  const count = packed.length;
  while (packed.length < 6) packed.push(ZERO4);
  return { count, packed };
}

/** Planes in window-relative mesh µm (`p_mesh = p_um - origin`). */
export function planesToMesh(
  planes: readonly ClipPlane[],
  origin: readonly [number, number, number],
): { count: number; packed: [number, number, number, number][] } {
  const packed: [number, number, number, number][] = [];
  for (const plane of planes) {
    if (!plane.visible || packed.length >= 6) continue;
    const shift = plane.n[0] * origin[0] + plane.n[1] * origin[1] + plane.n[2] * origin[2];
    packed.push([plane.n[0], plane.n[1], plane.n[2], plane.d - shift]);
  }
  const count = packed.length;
  while (packed.length < 6) packed.push(ZERO4);
  return { count, packed };
}

/**
 * Shader-space hard flags (x0, x1, y0, y1, z0, z1). Y is flipped:
 * shader y0 is the high data-y face.
 */
export function hardBoundaryFlags(
  cut: readonly [number, number, number, number, number, number],
  winX: Range,
  winY: Range,
  stackZ: Range,
  eps = 0.5,
): [number, number, number, number, number, number] {
  const x0 = cut[0] > winX[0] + eps ? 1 : 0;
  const x1 = cut[1] < winX[1] - eps ? 1 : 0;
  const yLo = cut[2] > winY[0] + eps ? 1 : 0;
  const yHi = cut[3] < winY[1] - eps ? 1 : 0;
  const z0 = cut[4] > stackZ[0] + eps ? 1 : 0;
  const z1 = cut[5] < stackZ[1] - eps ? 1 : 0;
  return [x0, x1, yHi, yLo, z0, z1];
}

/** Data-space hard flags for meshes and landmarks (x0, x1, y0, y1, z0, z1). */
export function hardBoundaryData(
  cut: readonly [number, number, number, number, number, number],
  winX: Range,
  winY: Range,
  stackZ: Range,
  eps = 0.5,
): [number, number, number, number, number, number] {
  return [
    cut[0] > winX[0] + eps ? 1 : 0,
    cut[1] < winX[1] - eps ? 1 : 0,
    cut[2] > winY[0] + eps ? 1 : 0,
    cut[3] < winY[1] - eps ? 1 : 0,
    cut[4] > stackZ[0] + eps ? 1 : 0,
    cut[5] < stackZ[1] - eps ? 1 : 0,
  ];
}

export function vignetteFactor(
  t: number,
  hardLo: number,
  hardHi: number,
  band = VIGNETTE_BAND,
): number {
  if (band <= 0) return 1;
  const lo = hardLo > 0.5 ? 1 : smoothstep(0, band, t);
  const hi = hardHi > 0.5 ? 1 : smoothstep(0, band, 1 - t);
  return lo * hi;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0 || 1;
  const u = Math.min(1, Math.max(0, (x - edge0) / span));
  return u * u * (3 - 2 * u);
}

export function pointVignette(
  x: number,
  y: number,
  winX: Range,
  winY: Range,
  hard: readonly [number, number, number, number, number, number],
  band = VIGNETTE_BAND,
): number {
  const tx = (x - winX[0]) / (winX[1] - winX[0] || 1);
  const ty = (y - winY[0]) / (winY[1] - winY[0] || 1);
  return vignetteFactor(tx, hard[0], hard[1], band) * vignetteFactor(ty, hard[2], hard[3], band);
}
