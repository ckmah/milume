import type { ChunkCache } from "@/widgets/volume-cube/chunk-cache";
import { loadVolumePyramid } from "@/widgets/volume-cube/load-volume-pyramid";
import { installWorkerZstd } from "@/widgets/volume-cube/zstd-codec";
import type { VolumeCommClient } from "@/widgets/volume-cube/volume-comm";
import { axisSize, type ZarrSource } from "@/widgets/volume-cube/window-source";

import type { BrickKey, LevelGeom } from "./bricks";

/** Longest brick side in y or x. */
const BRICK_SIDE = 128;

/**
 * How many bricks one chunk side splits into. A stored chunk can be a thousand voxels
 * wide, and the view would then have to hold far more than it sees to draw the finest level.
 */
export function bricksPerChunk(chunk: number): number {
  let n = Math.ceil(chunk / BRICK_SIDE);
  while (chunk % n) n++;
  return chunk / n >= BRICK_SIDE / 4 ? n : 1;
}

/** The `volume` trait fields the view reads. */
export type VolumeTrait = {
  image_url?: string;
  is_3d?: boolean;
  voxel_size_um?: number[];
  origin_um?: number[];
};

/** One brick's texels: one array per channel of the image, (z, y, x) order. */
export type BrickTexels = { channels: ArrayBufferView[]; bytes: number };

/** The volume pyramid as levels of bricks. The one place that knows zarr. */
export type VolumeSource = {
  levels: LevelGeom[];
  /** Viv's name for the texel type ("Uint8", "Uint16", ...). */
  dtype: string;
  read(key: BrickKey): Promise<BrickTexels>;
};

/** A 3D image the view can tilt into: a pyramid with a z axis. */
export function hasTiltableVolume(volume: VolumeTrait | null | undefined): boolean {
  return Boolean(volume?.image_url && volume.is_3d);
}

function levelGeom(source: ZarrSource, base: ZarrSource, index: number, volume: VolumeTrait): LevelGeom {
  const [vz, vy, vx] = (volume.voxel_size_um ?? [1, 1, 1]) as [number, number, number];
  const [oz, oy, ox] = (volume.origin_um ?? [0, 0, 0]) as [number, number, number];
  const axes = ["z", "y", "x"] as const;
  const chunkAlong = (a: string) => {
    const i = source.labels.indexOf(a);
    return i >= 0 ? source._data.chunks[i]! : 1;
  };
  const factor = axes.map((a) => axisSize(base, a) / axisSize(source, a));
  return {
    index,
    shape: [axisSize(source, "z"), axisSize(source, "y"), axisSize(source, "x")],
    chunk: [chunkAlong("z"), chunkAlong("y") / bricksPerChunk(chunkAlong("y")), chunkAlong("x") / bricksPerChunk(chunkAlong("x"))],
    voxelUm: [vz * factor[0]!, vy * factor[1]!, vx * factor[2]!],
    originUm: [oz, oy, ox],
    zTopUm: oz + axisSize(base, "z") * vz,
  };
}

/**
 * Opens the image pyramid once and reads bricks through the widget's chunk
 * cache, under the same keys as the Inspect cube, so both share decoded chunks.
 */
export async function openVolumeSource(
  volume: VolumeTrait,
  comm: VolumeCommClient | null,
  cache: ChunkCache | null,
): Promise<VolumeSource> {
  installWorkerZstd();
  const url = volume.image_url ?? "";
  const pyramid = await loadVolumePyramid(url, comm);
  pyramid.forEach((level, i) => cache?.attach(level._data, `${url}#${i}`));
  const base = pyramid[0]!;
  const levels = pyramid.map((source, i) => levelGeom(source, base, i, volume));
  const channels = axisSize(base, "c");
  const dtype = base.dtype.charAt(0).toUpperCase() + base.dtype.slice(1);

  /** Bricks of one chunk ask for it together; fetch it once. */
  const pending = new Map<string, Promise<{ data: unknown }>>();
  function chunkAt(level: number, coords: number[]) {
    const id = `${level}:${coords.join(",")}`;
    let hit = pending.get(id);
    if (!hit) {
      hit = pyramid[level]!._data.getChunk(coords).finally(() => pending.delete(id));
      pending.set(id, hit);
    }
    return hit;
  }

  async function read(key: BrickKey): Promise<BrickTexels> {
    const source = pyramid[key.level]!;
    const arr = source._data;
    const ci = source.labels.indexOf("c");
    const perChunk = ci >= 0 ? arr.chunks[ci]! : 1;
    const chunkShape = (axis: string) => arr.chunks[source.labels.indexOf(axis)]!;
    const [Bz, By, Bx] = levels[key.level]!.chunk;
    const Cy = chunkShape("y");
    const Cx = chunkShape("x");
    const [ny, nx] = [Cy / By, Cx / Bx];
    const at = { z: key.cz, y: Math.floor(key.cy / ny), x: Math.floor(key.cx / nx) };
    const coords = (c: number) => source.labels.map((l) => (l === "c" ? c : at[l as "z" | "y" | "x"] ?? 0));
    const chunks = await Promise.all(
      Array.from({ length: Math.ceil(channels / perChunk) }, (_, c) => chunkAt(key.level, coords(c))),
    );
    const plane = Bz * Cy * Cx;
    const [y0, x0] = [(key.cy % ny) * By, (key.cx % nx) * Bx];
    const out: ArrayBufferView[] = [];
    let bytes = 0;
    for (const chunk of chunks) {
      const data = chunk.data as Uint8Array;
      for (let c = 0; c < perChunk && out.length < channels; c++) {
        let texels = data.subarray(c * plane, (c + 1) * plane);
        if (ny > 1 || nx > 1) {
          const brick = new (data.constructor as Uint8ArrayConstructor)(Bz * By * Bx);
          for (let z = 0; z < Bz; z++) {
            for (let y = 0; y < By; y++) {
              const from = (z * Cy + y0 + y) * Cx + x0;
              brick.set(texels.subarray(from, from + Bx), (z * By + y) * Bx);
            }
          }
          texels = brick;
        }
        out.push(texels);
        bytes += texels.byteLength;
      }
    }
    return { channels: out, bytes };
  }

  return { levels, dtype, read };
}
