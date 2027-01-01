import { Matrix4 } from "@math.gl/core";

import { WINDOW_VOXEL_BUDGET } from "@/widgets/volume-cube/window-source";

import type { Footprint } from "./camera";

/**
 * Bricks: the volume as zarr chunks. A brick is one chunk of one pyramid level
 * (all its channels, its z extent, its xy tile), so LOD, budget, residency and
 * draw order are index arithmetic over `BrickKey`. Everything here is pure.
 *
 * World frame: µm, x right, y down (image rows), depth into the tissue from its
 * top face (depth = zTopUm - zUm).
 */

/** Voxels the footprint may load at the chosen level: the Inspect window's budget, padding included. */
export const VOXEL_BUDGET = WINDOW_VOXEL_BUDGET;
/** Bytes of brick texels kept resident across pans. */
export const RESIDENT_BYTES = 384 * 1024 * 1024;
/** Concurrent chunk fetches. */
export const IN_FLIGHT = 6;
/** Coarse-to-fine and backdrop-to-brick crossfade. */
export const FADE_MS = 150;

/** One pyramid level's geometry, parsed once from the zarr array. Axes are (z, y, x). */
export type LevelGeom = {
  index: number;
  shape: readonly [number, number, number];
  chunk: readonly [number, number, number];
  voxelUm: readonly [number, number, number];
  /** µm of voxel (0, 0, 0)'s corner. */
  originUm: readonly [number, number, number];
  /** µm of the volume's top face: depth 0. */
  zTopUm: number;
};

export type BrickKey = { level: number; cz: number; cy: number; cx: number };
export const brickId = (k: BrickKey) => `${k.level}/${k.cz}/${k.cy}/${k.cx}`;

export type BrickBox = {
  key: BrickKey;
  /** µm box; depth0 < depth1. */
  um: { x0: number; x1: number; y0: number; y1: number; depth0: number; depth1: number };
  /** Voxels holding data (z, y, x): an edge chunk is padded with fill past them. */
  valid: [number, number, number];
  /** Texture shape (z, y, x): the chunk's shape, padding included. */
  dims: [number, number, number];
};

export type BrickState = "loading" | "ready" | "failed";

export type BrickEntry = {
  box: BrickBox;
  state: BrickState;
  /** When the store last wanted it (ms). */
  lastWanted: number;
  /** When it became ready (ms); fades count from here. */
  readyAt: number;
  bytes: number;
};

const chunksAlong = (level: LevelGeom, axis: 0 | 1 | 2) => Math.ceil(level.shape[axis] / level.chunk[axis]);

export function brickBox(level: LevelGeom, key: BrickKey): BrickBox {
  const [Cz, Cy, Cx] = level.chunk;
  const [vz, vy, vx] = level.voxelUm;
  const [oz, oy, ox] = level.originUm;
  const valid: [number, number, number] = [
    Math.min(Cz, level.shape[0] - key.cz * Cz),
    Math.min(Cy, level.shape[1] - key.cy * Cy),
    Math.min(Cx, level.shape[2] - key.cx * Cx),
  ];
  const zLo = oz + key.cz * Cz * vz;
  return {
    key,
    um: {
      x0: ox + key.cx * Cx * vx,
      x1: ox + (key.cx * Cx + valid[2]) * vx,
      y0: oy + key.cy * Cy * vy,
      y1: oy + (key.cy * Cy + valid[1]) * vy,
      depth0: level.zTopUm - (zLo + valid[0] * vz),
      depth1: level.zTopUm - zLo,
    },
    valid,
    dims: [Cz, Cy, Cx],
  };
}

/**
 * Texel (x, y, plane) of the brick to world µm. The z scale is negative: plane
 * 0 is the brick's deepest, and depth shrinks toward the top face.
 */
export function brickModelMatrix(level: LevelGeom, box: BrickBox): Matrix4 {
  const [vz, vy, vx] = level.voxelUm;
  return new Matrix4().translate([box.um.x0, box.um.y0, box.um.depth1]).scale([vx, vy, -vz]);
}

const range = (lo: number, hi: number, size: number, n: number): [number, number] => [
  Math.max(0, Math.floor(lo / size)),
  Math.min(n - 1, Math.ceil(hi / size) - 1),
];

/** The brick's texel planes between depths `near` and `far` (plane 0 is its deepest), or null when it has none there. */
export function planesIn(box: BrickBox, voxelUmZ: number, near: number, far: number): [number, number] | null {
  const lo = Math.max(0, (box.um.depth1 - far) / voxelUmZ);
  const hi = Math.min(box.valid[0], (box.um.depth1 - near) / voxelUmZ);
  return hi > lo ? [lo, hi] : null;
}

/** The brick's texel range on x or y inside the cut [lo, hi] µm, or null when none. */
export function texelsIn(umStart: number, voxelUm: number, valid: number, lo: number, hi: number): [number, number] | null {
  const a = Math.max(0, (lo - umStart) / voxelUm);
  const b = Math.min(valid, (hi - umStart) / voxelUm);
  return b > a ? [a, b] : null;
}

/** Keys of `level` the footprint touches, nearest to `focus` (µm) first: the fetch order. */
export function bricksFor(level: LevelGeom, foot: Footprint, focus: readonly [number, number]): BrickKey[] {
  const [Cz, Cy, Cx] = level.chunk;
  const [vz, vy, vx] = level.voxelUm;
  const [oz, oy, ox] = level.originUm;
  const [x0, x1] = range(foot.x0 - ox, foot.x1 - ox, Cx * vx, chunksAlong(level, 2));
  const [y0, y1] = range(foot.y0 - oy, foot.y1 - oy, Cy * vy, chunksAlong(level, 1));
  const [z0, z1] = range(level.zTopUm - foot.depth1 - oz, level.zTopUm - foot.depth0 - oz, Cz * vz, chunksAlong(level, 0));
  const keys: BrickKey[] = [];
  for (let cz = z0; cz <= z1; cz++) {
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) keys.push({ level: level.index, cz, cy, cx });
    }
  }
  const far = (k: BrickKey) =>
    Math.hypot(ox + (k.cx + 0.5) * Cx * vx - focus[0], oy + (k.cy + 0.5) * Cy * vy - focus[1]);
  return keys.sort((a, b) => far(a) - far(b));
}

/**
 * Bricks one brick beyond the view in x and y, nearest first, as far as `budget` voxels
 * allow after the wanted ones: what a small pan would need next.
 */
export function ringFor(
  level: LevelGeom,
  foot: Footprint,
  focus: readonly [number, number],
  wanted: readonly BrickKey[],
  budget = VOXEL_BUDGET,
): BrickKey[] {
  const [Cz, Cy, Cx] = level.chunk;
  const padX = Cx * level.voxelUm[2];
  const padY = Cy * level.voxelUm[1];
  const grown = { ...foot, x0: foot.x0 - padX, x1: foot.x1 + padX, y0: foot.y0 - padY, y1: foot.y1 + padY };
  const have = new Set(wanted.map(brickId));
  const room = Math.max(0, Math.floor(budget / (Cz * Cy * Cx)) - wanted.length);
  return bricksFor(level, grown, focus)
    .filter((k) => !have.has(brickId(k)))
    .slice(0, room);
}

/**
 * The level to draw at `pxPerUm`: the finest whose voxels are at least
 * `minVoxelPx` on screen (finer is wasted), made coarser until the footprint's
 * bricks hold at most `budget` voxels. Null when even the coarsest holds more.
 */
export function levelFor(
  levels: readonly LevelGeom[],
  pxPerUm: number,
  foot: Footprint,
  budget = VOXEL_BUDGET,
  minVoxelPx = 0.75,
): LevelGeom | null {
  let i = levels.findIndex((l) => Math.min(l.voxelUm[1], l.voxelUm[2]) * pxPerUm >= minVoxelPx);
  if (i < 0) i = levels.length - 1;
  for (; i < levels.length; i++) {
    const level = levels[i]!;
    const [Cz, Cy, Cx] = level.chunk;
    if (bricksFor(level, foot, [0, 0]).length * Cz * Cy * Cx <= budget) return level;
  }
  return null;
}

/** The key of `level` holding µm point (x, y, depth). */
function keyAt(level: LevelGeom, x: number, y: number, depth: number): BrickKey {
  const [Cz, Cy, Cx] = level.chunk;
  const [vz, vy, vx] = level.voxelUm;
  const [oz, oy, ox] = level.originUm;
  return {
    level: level.index,
    cz: Math.floor((level.zTopUm - depth - oz) / (Cz * vz)),
    cy: Math.floor((y - oy) / (Cy * vy)),
    cx: Math.floor((x - ox) / (Cx * vx)),
  };
}

function contains(outer: BrickBox["um"], inner: BrickBox["um"]): boolean {
  const e = 1e-6;
  return (
    outer.x0 <= inner.x0 + e && outer.x1 >= inner.x1 - e &&
    outer.y0 <= inner.y0 + e && outer.y1 >= inner.y1 - e &&
    outer.depth0 <= inner.depth0 + e && outer.depth1 >= inner.depth1 - e
  );
}

export type DrawItem = { key: BrickKey; alpha: number };

const fade = (now: number, since: number) => Math.max(0, Math.min(1, (now - since) / FADE_MS));

/**
 * What to draw this frame. A wanted brick that is not ready is stood in for by
 * the finest ready brick of a coarser level that covers it; that stand-in keeps
 * drawing until every wanted brick it covers is ready, and then the group
 * crossfades. Zooming out, a wanted brick's ready finer bricks stand in the same
 * way. A wanted brick with no stand-in fades in over the map once ready.
 */
export function drawPlan(
  wanted: readonly BrickKey[],
  entries: ReadonlyMap<string, BrickEntry>,
  now: number,
  levels: readonly LevelGeom[],
): DrawItem[] {
  const ready = (id: string) => entries.get(id)?.state === "ready";
  const byIndex = new Map(levels.map((l) => [l.index, l]));
  const out = new Map<string, DrawItem>();
  const put = (key: BrickKey, alpha: number) => {
    if (alpha <= 0) return;
    const id = brickId(key);
    const prev = out.get(id);
    out.set(id, { key, alpha: Math.max(alpha, prev?.alpha ?? 0) });
  };

  // Coarser stand-ins, grouped: the wanted bricks each one covers.
  const groups = new Map<string, BrickKey[]>();
  const alone: BrickKey[] = [];
  for (const key of wanted) {
    const level = byIndex.get(key.level)!;
    const box = brickBox(level, key);
    const cx = (box.um.x0 + box.um.x1) / 2;
    const cy = (box.um.y0 + box.um.y1) / 2;
    const cd = (box.um.depth0 + box.um.depth1) / 2;
    const coarser = levels.filter((l) => l.index > key.level).sort((a, b) => a.index - b.index);
    const stand = coarser.map((l) => keyAt(l, cx, cy, cd)).find((k) => ready(brickId(k)));
    if (stand) {
      const id = brickId(stand);
      groups.set(id, [...(groups.get(id) ?? []), key]);
    } else alone.push(key);
  }
  for (const [standId, members] of groups) {
    const stand = entries.get(standId)!.box.key;
    if (!members.every((k) => ready(brickId(k)))) {
      put(stand, 1);
      continue;
    }
    const s = fade(now, Math.max(...members.map((k) => entries.get(brickId(k))!.readyAt)));
    for (const k of members) put(k, s);
    put(stand, 1 - s);
  }

  // Finer stand-ins (zooming out), else a plain fade-in over the map.
  const finer = [...entries.values()].filter((e) => e.state === "ready");
  for (const key of alone) {
    const id = brickId(key);
    const box = brickBox(byIndex.get(key.level)!, key);
    const inside = finer.filter((e) => e.box.key.level < key.level && contains(box.um, e.box.um));
    if (!ready(id)) {
      for (const e of inside) put(e.box.key, 1);
      continue;
    }
    const s = fade(now, entries.get(id)!.readyAt);
    put(key, s);
    for (const e of inside) put(e.box.key, 1 - s);
  }
  return [...out.values()];
}

/** Whether any brick in the plan is mid-fade (the caller keeps animating). */
export function planFading(plan: readonly DrawItem[]): boolean {
  return plan.some((d) => d.alpha > 0 && d.alpha < 1);
}

/**
 * Back to front. Per axis, the gap from the eye to a box only grows along a ray
 * leaving the eye, so a box behind another on any ray has a gap sum at least as
 * large: descending gap sum is a visibility order for bricks of one level.
 * Ties put coarser bricks first, under the finer ones fading in over them.
 */
export function drawOrder<T extends { box: BrickBox }>(items: readonly T[], eye: readonly [number, number, number]): T[] {
  const gap = (lo: number, hi: number, e: number) => Math.max(0, lo - e, e - hi);
  const key = ({ box: { um } }: T) =>
    gap(um.x0, um.x1, eye[0]) + gap(um.y0, um.y1, eye[1]) + gap(um.depth0, um.depth1, eye[2]);
  return [...items].sort((a, b) => key(b) - key(a) || b.box.key.level - a.box.key.level);
}

/** Ids to keep resident: every wanted brick, then the most recently wanted until `residentBytes`. */
export function retain(
  entries: ReadonlyMap<string, BrickEntry>,
  wanted: ReadonlySet<string>,
  residentBytes = RESIDENT_BYTES,
): Set<string> {
  const keep = new Set<string>();
  let bytes = 0;
  for (const id of wanted) {
    const e = entries.get(id);
    if (!e) continue;
    keep.add(id);
    bytes += e.bytes;
  }
  const rest = [...entries].filter(([id]) => !keep.has(id)).sort((a, b) => b[1].lastWanted - a[1].lastWanted);
  for (const [id, e] of rest) {
    if (bytes + e.bytes > residentBytes) break;
    keep.add(id);
    bytes += e.bytes;
  }
  return keep;
}
