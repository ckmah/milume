import { projectPreModelToViewPixel } from "./cut-faces";
import type { ClipPlane, SliceBounds, SliceState } from "./slice-state";

type Vec3 = [number, number, number];
type Cam = { zoom: number; rotationX: number; rotationOrbit: number };
type ViewSize = { width: number; height: number };

export type ProjectedPlane = {
  id: string;
  selected: boolean;
  color: string;
  outline: { x: number; y: number }[];
  disc: { x: number; y: number }[];
  center: { x: number; y: number };
  tip: { x: number; y: number };
};

const COLORS = ["#f2c14e", "#6ec1ff", "#ff8fab", "#9be37d", "#d4a5ff", "#ffb36b"];

/** µm point → pre-model, Y flipped to match the cube frame. */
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

/** The window centre dropped onto the plane. Tilts pivot here so the cut stays put. */
export function planeAnchor(plane: ClipPlane, bounds: SliceBounds): [number, number, number] {
  return planePoint(plane, 0, 0, bounds);
}

function planePoint(plane: ClipPlane, u: number, v: number, bounds: SliceBounds): [number, number, number] {
  const n = plane.n;
  const helper: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const ax = normalize(cross(n, helper));
  const ay = cross(n, ax);
  const span = Math.max(bounds.x[1] - bounds.x[0], bounds.y[1] - bounds.y[0], bounds.z[1] - bounds.z[0]);
  const r = span * 0.28;
  const c: Vec3 = [n[0] * plane.d, n[1] * plane.d, n[2] * plane.d];
  // The plane through the origin along n is at distance d. Shift the centre into the window.
  const mid: Vec3 = [
    (bounds.x[0] + bounds.x[1]) / 2,
    (bounds.y[0] + bounds.y[1]) / 2,
    (bounds.z[0] + bounds.z[1]) / 2,
  ];
  const dist = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] - plane.d;
  const center: Vec3 = [mid[0] - n[0] * dist, mid[1] - n[1] * dist, mid[2] - n[2] * dist];
  void c;
  return [
    center[0] + ax[0] * u * r + ay[0] * v * r,
    center[1] + ax[1] * u * r + ay[1] * v * r,
    center[2] + ax[2] * u * r + ay[2] * v * r,
  ];
}

function normalize(n: Vec3): Vec3 {
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function ring(plane: ClipPlane, bounds: SliceBounds, size: Vec3, cam: Cam, target: Vec3, view: ViewSize) {
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const p = planePoint(plane, Math.cos(a), Math.sin(a), bounds);
    pts.push(projectPreModelToViewPixel(umToPre(p[0], p[1], p[2], bounds, size), cam, target, view));
  }
  return pts;
}

export function projectPlanes(
  state: SliceState,
  bounds: SliceBounds,
  size: Vec3,
  cam: Cam,
  target: Vec3,
  view: ViewSize,
): ProjectedPlane[] {
  return state.planes
    .filter((plane) => plane.visible)
    .map((plane, index) => {
      const outline = ring(plane, bounds, size, cam, target, view);
      const selected = plane.id === state.selectedId;
      const centerUm = planePoint(plane, 0, 0, bounds);
      const tipUm: [number, number, number] = [
        centerUm[0] + plane.n[0] * 18,
        centerUm[1] + plane.n[1] * 18,
        centerUm[2] + plane.n[2] * 18,
      ];
      const center = projectPreModelToViewPixel(umToPre(centerUm[0], centerUm[1], centerUm[2], bounds, size), cam, target, view);
      const tip = projectPreModelToViewPixel(umToPre(tipUm[0], tipUm[1], tipUm[2], bounds, size), cam, target, view);
      return {
        id: plane.id,
        selected,
        color: COLORS[index % COLORS.length]!,
        outline,
        disc: selected ? outline : [],
        center,
        tip,
      };
    });
}

export function hitPlane(
  projected: readonly ProjectedPlane[],
  x: number,
  y: number,
): { id: string; part: "disc" | "ring" | "arrow" } | null {
  for (const plane of projected) {
    if (plane.selected) {
      if (Math.hypot(x - plane.tip.x, y - plane.tip.y) < 10) return { id: plane.id, part: "arrow" };
      if (nearRing(plane.outline, x, y, 8)) return { id: plane.id, part: "ring" };
      if (inside(plane.disc, x, y)) return { id: plane.id, part: "disc" };
    } else if (nearRing(plane.outline, x, y, 7)) {
      return { id: plane.id, part: "ring" };
    }
  }
  return null;
}

function nearRing(pts: { x: number; y: number }[], x: number, y: number, tol: number): boolean {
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

function inside(pts: { x: number; y: number }[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y || 1) + a.x) odd = !odd;
  }
  return odd;
}

function pathOf(pts: { x: number; y: number }[]): string {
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
      {planes.map((plane) => (
        <g key={plane.id}>
          {plane.selected ? (
            <path d={pathOf(plane.disc)} fill={plane.color} fillOpacity={0.16} stroke="none" />
          ) : null}
          <path
            d={pathOf(plane.outline)}
            fill="none"
            stroke={plane.color}
            strokeOpacity={plane.selected ? 0.95 : 0.45}
            strokeWidth={plane.selected ? 1.6 : 1}
          />
          {plane.selected ? (
            <line
              x1={plane.center.x}
              y1={plane.center.y}
              x2={plane.tip.x}
              y2={plane.tip.y}
              stroke={plane.color}
              strokeWidth={1.6}
            />
          ) : null}
        </g>
      ))}
    </svg>
  );
}
