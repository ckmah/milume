import { projectPreModelToViewPixel } from "./cut-faces";
import type { ClipPlane, SliceBounds, SliceState } from "./slice-state";

type Vec3 = [number, number, number];
type Cam = { zoom: number; rotationX: number; rotationOrbit: number };
type ViewSize = { width: number; height: number };
type Pt = { x: number; y: number };

export type PlaneHitPart = "body" | "edge" | "corner" | "outline";

export type ProjectedPlane = {
  id: string;
  selected: boolean;
  active: boolean;
  color: string;
  outline: Pt[];
  rect: Pt[];
  grips: Pt[];
  ticks: { a: Pt; b: Pt }[];
  center: Pt;
  readout: string;
};

const COLORS = ["#f2c14e", "#6ec1ff", "#ff8fab", "#9be37d", "#d4a5ff", "#ffb36b"];
const FEATHER = 0.18;

export function umToPre(
  x: number,
  y: number,
  z: number,
  bounds: SliceBounds,
  size: Vec3,
): Vec3 {
  const sx = bounds.x[1] - bounds.x[0] || 1;
  const sy = bounds.y[1] - bounds.y[0] || 1;
  const sz = bounds.z[1] - bounds.z[0] || 1;
  return [
    ((x - bounds.x[0]) / sx) * size[0],
    (1 - (y - bounds.y[0]) / sy) * size[1],
    ((z - bounds.z[0]) / sz) * size[2],
  ];
}

export function planeAnchor(plane: ClipPlane, bounds: SliceBounds): [number, number, number] {
  return planeCenter(plane, bounds);
}

function planeCenter(plane: ClipPlane, bounds: SliceBounds): Vec3 {
  const n = plane.n;
  const mid: Vec3 = [
    (bounds.x[0] + bounds.x[1]) / 2,
    (bounds.y[0] + bounds.y[1]) / 2,
    (bounds.z[0] + bounds.z[1]) / 2,
  ];
  const dist = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] - plane.d;
  return [mid[0] - n[0] * dist, mid[1] - n[1] * dist, mid[2] - n[2] * dist];
}

function normalize(n: Vec3): Vec3 {
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function planeBasis(n: Vec3): { ax: Vec3; ay: Vec3 } {
  const helper: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const ax = normalize(cross(n, helper));
  return { ax, ay: cross(n, ax) };
}

function boxCorners(bounds: SliceBounds): Vec3[] {
  const xs = bounds.x;
  const ys = bounds.y;
  const zs = bounds.z;
  const out: Vec3[] = [];
  for (const x of xs) for (const y of ys) for (const z of zs) out.push([x, y, z]);
  return out;
}

const BOX_EDGES: [number, number][] = [
  [0, 1],
  [0, 2],
  [0, 4],
  [1, 3],
  [1, 5],
  [2, 3],
  [2, 6],
  [3, 7],
  [4, 5],
  [4, 6],
  [5, 7],
  [6, 7],
];

function uniquePoints(pts: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const p of pts) {
    if (out.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-4)) continue;
    out.push(p);
  }
  return out;
}

/** Intersection polygon of the plane with the volume box, ordered around the centre. */
export function planeBoxOutline(plane: ClipPlane, bounds: SliceBounds): Vec3[] {
  const corners = boxCorners(bounds);
  const hits: Vec3[] = [];
  for (const [i, j] of BOX_EDGES) {
    const a = corners[i]!;
    const b = corners[j]!;
    const da = plane.n[0] * a[0] + plane.n[1] * a[1] + plane.n[2] * a[2] - plane.d;
    const db = plane.n[0] * b[0] + plane.n[1] * b[1] + plane.n[2] * b[2] - plane.d;
    if (da === 0) hits.push(a);
    if (db === 0) hits.push(b);
    if (da * db < 0) {
      const t = da / (da - db);
      hits.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  const pts = uniquePoints(hits);
  if (pts.length < 3) return pts;
  const c = planeCenter(plane, bounds);
  const { ax, ay } = planeBasis(plane.n);
  return pts.slice().sort((p, q) => {
    const ap = Math.atan2(
      (p[0] - c[0]) * ay[0] + (p[1] - c[1]) * ay[1] + (p[2] - c[2]) * ay[2],
      (p[0] - c[0]) * ax[0] + (p[1] - c[1]) * ax[1] + (p[2] - c[2]) * ax[2],
    );
    const aq = Math.atan2(
      (q[0] - c[0]) * ay[0] + (q[1] - c[1]) * ay[1] + (q[2] - c[2]) * ay[2],
      (q[0] - c[0]) * ax[0] + (q[1] - c[1]) * ax[1] + (q[2] - c[2]) * ax[2],
    );
    return ap - aq;
  });
}

function expandRect(outline: Vec3[], plane: ClipPlane, bounds: SliceBounds): Vec3[] {
  if (outline.length < 3) return outline;
  const c = planeCenter(plane, bounds);
  const { ax, ay } = planeBasis(plane.n);
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const p of outline) {
    const du = (p[0] - c[0]) * ax[0] + (p[1] - c[1]) * ax[1] + (p[2] - c[2]) * ax[2];
    const dv = (p[0] - c[0]) * ay[0] + (p[1] - c[1]) * ay[1] + (p[2] - c[2]) * ay[2];
    u0 = Math.min(u0, du);
    u1 = Math.max(u1, du);
    v0 = Math.min(v0, dv);
    v1 = Math.max(v1, dv);
  }
  const padU = Math.max((u1 - u0) * FEATHER, 4);
  const padV = Math.max((v1 - v0) * FEATHER, 4);
  u0 -= padU;
  u1 += padU;
  v0 -= padV;
  v1 += padV;
  const corner = (u: number, v: number): Vec3 => [
    c[0] + ax[0] * u + ay[0] * v,
    c[1] + ax[1] * u + ay[1] * v,
    c[2] + ax[2] * u + ay[2] * v,
  ];
  return [corner(u0, v0), corner(u1, v0), corner(u1, v1), corner(u0, v1)];
}

function projectUm(p: Vec3, bounds: SliceBounds, size: Vec3, cam: Cam, target: Vec3, view: ViewSize): Pt {
  return projectPreModelToViewPixel(umToPre(p[0], p[1], p[2], bounds, size), cam, target, view);
}

function tiltDegrees(n: Vec3): number {
  const ax = Math.max(Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2]));
  return Math.round((Math.acos(Math.min(1, ax)) * 180) / Math.PI);
}

function depthUm(plane: ClipPlane, bounds: SliceBounds): number {
  return Math.round(planeCenter(plane, bounds)[2]);
}

function rulerTicks(rect: Vec3[], bounds: SliceBounds, size: Vec3, cam: Cam, target: Vec3, view: ViewSize) {
  const ticks: { a: Pt; b: Pt }[] = [];
  if (rect.length < 4) return ticks;
  const edges: [Vec3, Vec3, Vec3][] = [
    [rect[0]!, rect[1]!, rect[3]!],
    [rect[0]!, rect[3]!, rect[1]!],
  ];
  for (const [a, b, inward] of edges) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
    const step = len > 80 ? 20 : 10;
    const ix = inward[0] - a[0];
    const iy = inward[1] - a[1];
    const iz = inward[2] - a[2];
    const il = Math.hypot(ix, iy, iz) || 1;
    for (let d = step; d < len - 1; d += step) {
      const t = d / len;
      const p: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const q: Vec3 = [p[0] + (ix / il) * 3.2, p[1] + (iy / il) * 3.2, p[2] + (iz / il) * 3.2];
      ticks.push({
        a: projectUm(p, bounds, size, cam, target, view),
        b: projectUm(q, bounds, size, cam, target, view),
      });
    }
  }
  return ticks;
}

export function projectPlanes(
  state: SliceState,
  bounds: SliceBounds,
  size: Vec3,
  cam: Cam,
  target: Vec3,
  view: ViewSize,
  hoverId: string | null = null,
): ProjectedPlane[] {
  return state.planes
    .filter((plane) => plane.visible)
    .map((plane, index) => {
      const outlineUm = planeBoxOutline(plane, bounds);
      const rectUm = expandRect(outlineUm, plane, bounds);
      const selected = plane.id === state.selectedId;
      const centerUm = planeCenter(plane, bounds);
      return {
        id: plane.id,
        selected,
        active: hoverId === plane.id,
        color: COLORS[index % COLORS.length]!,
        outline: outlineUm.map((p) => projectUm(p, bounds, size, cam, target, view)),
        rect: rectUm.map((p) => projectUm(p, bounds, size, cam, target, view)),
        grips: rectUm.map((p) => projectUm(p, bounds, size, cam, target, view)),
        ticks: rulerTicks(rectUm, bounds, size, cam, target, view),
        center: projectUm(centerUm, bounds, size, cam, target, view),
        readout: `${depthUm(plane, bounds)} µm · ${tiltDegrees(plane.n)}°`,
      };
    });
}

export function hitPlane(
  projected: readonly ProjectedPlane[],
  x: number,
  y: number,
): { id: string; part: PlaneHitPart } | null {
  for (const plane of projected) {
    if (plane.active || plane.selected) {
      for (const grip of plane.grips) {
        if (Math.hypot(x - grip.x, y - grip.y) < 12) return { id: plane.id, part: "corner" };
      }
      if (plane.active && nearRing(plane.rect, x, y, 8)) return { id: plane.id, part: "edge" };
      if (plane.active && inside(plane.rect, x, y)) return { id: plane.id, part: "body" };
    }
    if (nearRing(plane.outline, x, y, 7) || inside(plane.outline, x, y)) {
      return { id: plane.id, part: plane.active ? "body" : "outline" };
    }
  }
  return null;
}

function nearRing(pts: Pt[], x: number, y: number, tol: number): boolean {
  if (pts.length < 2) return false;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    if (distToSeg(x, y, a.x, a.y, b.x, b.y) <= tol) return true;
  }
  return false;
}

function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy || 1;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function inside(pts: Pt[], x: number, y: number): boolean {
  if (pts.length < 3) return false;
  let odd = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y || 1) + a.x) odd = !odd;
  }
  return odd;
}

function pathOf(pts: Pt[]): string {
  if (!pts.length) return "";
  return pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ") + " Z";
}

export function PlaneGizmo({
  planes,
  width,
  height,
}: {
  planes: readonly ProjectedPlane[];
  width: number;
  height: number;
}) {
  if (!planes.length || width < 2) return null;
  return (
    <svg className="volume-cube__gizmo" width={width} height={height} aria-hidden>
      <defs>
        <filter id="volume-cube-plane-feather" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3.5" />
        </filter>
      </defs>
      {planes.map((plane) => (
        <g key={plane.id}>
          {plane.active && plane.rect.length >= 3 ? (
            <path
              d={pathOf(plane.rect)}
              fill={plane.color}
              fillOpacity={0.07}
              stroke="none"
              filter="url(#volume-cube-plane-feather)"
            />
          ) : null}
          <path
            d={pathOf(plane.outline)}
            fill="none"
            stroke={plane.color}
            strokeOpacity={plane.selected ? 0.95 : 0.55}
            strokeWidth={plane.selected ? 1.6 : 1.1}
          />
          {plane.active
            ? plane.ticks.map((tick, i) => (
                <line
                  key={i}
                  x1={tick.a.x}
                  y1={tick.a.y}
                  x2={tick.b.x}
                  y2={tick.b.y}
                  stroke={plane.color}
                  strokeOpacity={0.55}
                  strokeWidth={1}
                />
              ))
            : null}
          {plane.active
            ? plane.grips.map((grip, i) => (
                <rect
                  key={i}
                  x={grip.x - 3}
                  y={grip.y - 3}
                  width={6}
                  height={6}
                  fill={plane.color}
                  fillOpacity={0.85}
                />
              ))
            : null}
          {plane.active ? (
            <text
              x={plane.center.x}
              y={plane.center.y - 8}
              textAnchor="middle"
              fill={plane.color}
              fontSize={11}
            >
              {plane.readout}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  );
}
