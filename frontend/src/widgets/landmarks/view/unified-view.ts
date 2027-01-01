import type { ImageChannelRow } from "@/widgets/landmarks/use-landmarks-model";
import type { ChunkCache } from "@/widgets/volume-cube/chunk-cache";
import type { CellPolygons } from "@/widgets/volume-cube/cell-mesh-source";
import type { VolumeCommClient } from "@/widgets/volume-cube/volume-comm";

import { type BrickXR3DLayer, brickLayer, brickLook } from "./brick-layers";
import { BrickStore } from "./brick-store";
import { type CellPoint, cellDiscs } from "./cell-discs";
import { CellShapes } from "./cell-shapes";
import type { Layer } from "@deck.gl/core";
import type { Matrix4 } from "@math.gl/core";

import {
  type BrickBox,
  type LevelGeom,
  brickId,
  brickModelMatrix,
  bricksFor,
  planesIn,
  texelsIn,
  drawOrder,
  drawPlan,
  levelFor,
  planFading,
  retain,
  ringFor,
} from "./bricks";
import {
  type Camera,
  FLAT_POLICY,
  type Pose,
  type Size,
  type ZoomPolicy,
  footprintOf,
  ZOOM_POLICY,
  poseFor,
  spanUm,
  tiltFor,
  zoomAbout,
} from "./camera";
import { type Cuts, cutsFor } from "./cuts";
import { MapView, mapViewportFor } from "./map-view";
import { type VolumeSource, type VolumeTrait, hasTiltableVolume, openVolumeSource } from "./volume-source";

const MAX_PITCH = Math.max(...ZOOM_POLICY.map((row) => row.pitch));

/** Model reads the view needs (a slice of the anywidget model). */
type ModelLike = { get(key: string): unknown };

/** What the bricks did last frame, for probes and the plot host's data attributes. */
export type BrickStats = { level: number | null; wanted: number; ready: number; drawn: number; loading: number };

/** What to tell the user about the volume; null when there is nothing to say. */
export type VolumeStatus = { state: "loading" } | { state: "error"; message: string } | null;

/**
 * The map and the volume as one view: the engine asks what deck view state a
 * camera is, and which layers draw the volume. Zarr, levels, residency, fades
 * and draw order stay behind those calls.
 */
export function createUnifiedView({
  model,
  comm,
  cache,
  onChange,
  onPolicyChange,
}: {
  model: ModelLike;
  comm: VolumeCommClient | null;
  cache: ChunkCache | null;
  /** A brick landed or a fade is running: rebuild the volume layers. */
  onChange: () => void;
  /** The zoom policy changed (the volume's levels arrived): re-derive the pose of the current camera. */
  onPolicyChange: () => void;
}) {
  let source: VolumeSource | null = null;
  let store: BrickStore | null = null;
  let openedUrl = "";
  let openError = "";
  let lost = 0;
  let disposed = false;
  const shapes = new CellShapes(comm, onChange);
  let shapesDrawn = false;
  let centroid = false;
  let stats: BrickStats = { level: null, wanted: 0, ready: 0, drawn: 0, loading: 0 };

  const volume = () => (model.get("volume") ?? {}) as VolumeTrait;
  const matrices = new WeakMap<BrickBox, Matrix4>();
  const matrixOf = (level: LevelGeom, box: BrickBox) => {
    let m = matrices.get(box);
    if (!m) matrices.set(box, (m = brickModelMatrix(level, box)));
    return m;
  };

  function ensureSource() {
    const vol = volume();
    const url = vol.image_url ?? "";
    if (!hasTiltableVolume(vol) || url === openedUrl) return;
    openedUrl = url;
    openError = "";
    openVolumeSource(vol, comm, cache).then(
      (s) => {
        if (disposed || openedUrl !== url) return;
        store?.dispose();
        source = s;
        store = new BrickStore(s, onChange);
        onPolicyChange();
        onChange();
      },
      (err: unknown) => {
        console.warn("unified view: volume did not open:", err);
        if (disposed || openedUrl !== url) return;
        openError = `The volume did not open: ${err instanceof Error ? err.message : String(err)}`;
        onChange();
      },
    );
  }

  /** Tilt only into a 3D image whose levels are known, and not while the old Inspect flow owns the volume. */
  function policy(active: boolean): ZoomPolicy {
    return active && source && hasTiltableVolume(volume()) ? ZOOM_POLICY : FLAT_POLICY;
  }

  function look() {
    const vol = volume() as VolumeTrait & { channels?: ImageChannelRow[]; contrast_limits?: [number, number] };
    const rows = (model.get("_image_channels") as ImageChannelRow[] | undefined) ?? vol.channels ?? [];
    const number = (key: string, fallback: number) => {
      const value = Number(model.get(key) ?? fallback);
      return Number.isFinite(value) ? value : fallback;
    };
    const shown = model.get("_image_visible") !== false;
    return brickLook(shown ? rows : [], vol.contrast_limits ?? [0, 255], {
      alpha: number("_image_alpha", 0.55),
      gamma: number("_inspect_gamma", 1),
      mip: model.get("_image_mip") === true,
    });
  }

  /** The selected z range as depths below the top face; the whole volume when there is none. */
  function bandDepth(top: LevelGeom): { near: number; far: number } {
    const total = top.shape[0] * top.voxelUm[0];
    const lo = Number(model.get("z_band_lo_um"));
    const hi = Number(model.get("z_band_hi_um"));
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return { near: 0, far: total };
    const clamp = (d: number) => Math.max(0, Math.min(total, d));
    return { near: clamp(top.zTopUm - hi), far: clamp(top.zTopUm - lo) };
  }

  /** The cells in view as shapes, colored as the map's cell layer is. */
  function shapeLayer(
    flat: Layer,
    cells: () => readonly CellPoint[],
    c: Camera,
    size: Size,
    active: boolean,
    depth: { near: number; far: number; cue: number },
  ) {
    const vol = volume() as VolumeTrait & { cells?: CellPolygons };
    const fill = (flat.props.data as { attributes: { getFillColor?: { value: Uint8Array } } }).attributes.getFillColor;
    if (!source || !fill) return null;
    const vp = mapViewportFor(poseFor(c, size, policy(active)), size);
    return shapes.layer({
      cells: vol.cells,
      rows: String(model.get("volume_cell_rows") ?? ""),
      foot: footprintOf(vp, size, depth.far, depth.near),
      focus: [c.x, c.y],
      zTopUm: source.levels[0]!.zTopUm,
      cue: depth.cue,
      cuts: cuts(),
      centroid: centroid ? { points: cells(), zTopUm: source.levels[0]!.zTopUm } : null,
      colors: { key: JSON.stringify((flat.props as { updateTriggers?: { getFillColor?: unknown } }).updateTriggers?.getFillColor), value: fill.value },
    });
  }

  /** What is cut away: the x/y box, and the z range once the volume's top face is known. */
  function cuts(): Cuts {
    const top = source?.levels[0];
    const lo = Number(model.get("z_band_lo_um"));
    const hi = Number(model.get("z_band_hi_um"));
    // Unclamped, and a hair wide: a centre on an end of the range stays in.
    const band: Cuts["band"] = top && hi > lo ? [top.zTopUm - hi - 0.01, top.zTopUm - lo + 0.01] : [-1e9, 1e9];
    return cutsFor(model.get("volume_cut") as number[] | undefined, band);
  }

  return {
    setCentroidCut(on: boolean) {
      centroid = on;
      onChange();
    },

    /** Whether the z range is cut here, so the map's cell colors must not hide by it. */
    cutsZ: () => !!source,

    /** The volume's x/y extent in µm, or null before it opens. */
    extent(): { x: [number, number]; y: [number, number] } | null {
      const top = source?.levels[0];
      if (!top) return null;
      const [, ny, nx] = top.shape;
      const [, vy, vx] = top.voxelUm;
      const [, oy, ox] = top.originUm;
      return { x: [ox, ox + nx * vx], y: [oy, oy + ny * vy] };
    },

    /**
     * The deck view, carrying the controller props: deck rebuilds controllers only when a view or the
     * view state changes, and the derived pose leaves the view state equal, so a bare `controller`
     * prop change (Space to pan) would not reach the controller.
     */
    deckView: (controller: object) => new MapView({ controller }),

    /** The deck pose for this camera; `minRotationX` lets deck's controller keep pitches past top-down. */
    pose(c: Camera, size: Size, active: boolean): Pose & { minRotationX: number; maxRotationX: number } {
      return { ...poseFor(c, size, policy(active)), minRotationX: -180, maxRotationX: 0 };
    },

    /** How this camera shows the volume, or null when there is none to tilt into. */
    tilt(c: Camera, size: Size, active: boolean): "2d" | "3d" | null {
      const pol = policy(active);
      if (!pol.length) return null;
      return tiltFor(spanUm(c, size), pol).pitch > 1 ? "3d" : "2d";
    },

    /** The zoom where the view is just flat (the policy's widest row) or fully tilted (its closest). */
    zoomForTilt(want: "2d" | "3d", size: Size): number {
      const row = ZOOM_POLICY[want === "3d" ? ZOOM_POLICY.length - 1 : 0]!;
      return Math.log2(Math.min(size.width, size.height) / row.spanUm);
    },

    /** The camera at `zoom` that keeps the map point under `px` where it is. */
    zoomAbout(c: Camera, size: Size, zoom: number, px: [number, number], active: boolean): Camera {
      return zoomAbout(c, size, zoom, px, mapViewportFor, policy(active));
    },

    /** The volume's layers for this camera, back to front; empty while the policy keeps the volume off. */
    layers(c: Camera, size: Size, now: number, active: boolean): BrickXR3DLayer[] {
      ensureSource();
      const pol = policy(active);
      const { volume: strength, pitch } = tiltFor(spanUm(c, size), pol);
      if (!source || !store || strength <= 0) {
        store?.want([], now);
        lost = 0;
        stats = { level: null, wanted: 0, ready: 0, drawn: 0, loading: store?.counts().loading ?? 0 };
        return [];
      }
      const vp = mapViewportFor(poseFor(c, size, pol), size);
      const top = source.levels[0]!;
      const band = bandDepth(top);
      const foot = footprintOf(vp, size, band.far, band.near);
      const level = levelFor(source.levels, 2 ** c.zoom, foot);
      const wanted = level ? bricksFor(level, foot, [c.x, c.y]) : [];
      // The coarsest level first: a few small bricks that stand in while the sharp ones load.
      const coarsest = source.levels[source.levels.length - 1]!;
      const coarse = level && coarsest.index > level.index ? bricksFor(coarsest, foot, [c.x, c.y]) : [];
      const entries = store.entries();
      // Look around only once the view itself is complete, so it never waits behind the margin.
      const complete = wanted.every((k) => entries.get(brickId(k))?.state === "ready");
      const ring = level && complete ? ringFor(level, foot, [c.x, c.y], wanted) : [];
      const asked = [...coarse, ...wanted, ...ring];
      store.want(asked, now);
      store.evict(retain(entries, new Set(asked.map(brickId))));
      const plan = drawPlan(wanted, entries, now, source.levels);
      if (planFading(plan)) requestAnimationFrame(onChange);
      const eye = vp.cameraPosition as [number, number, number];
      const items = plan.map((d) => ({ ...d, box: entries.get(brickId(d.key))!.box }));
      // The onset thins the medium (per-sample alpha), not each brick's result: a ray split across two
      // bricks then composites as one, where fading each brick's coverage leaves dark seams.
      const base = look();
      // Coverage saturates over a ray's many steps, so the per-sample scale is eased (cubic) to read as a fade.
      const paint = { ...base, render: { ...base.render, imageAlpha: base.render.imageAlpha * strength ** 3, depthCue: pitch / MAX_PITCH } };
      const layers: BrickXR3DLayer[] = [];
      const cut = cuts();
      if (paint.channels.length) {
        for (const item of drawOrder(items, eye)) {
          const id = brickId(item.key);
          const texels = store.brick(id);
          const geom = source.levels[item.key.level]!;
          const [voxelZ, voxelY, voxelX] = geom.voxelUm;
          const planes = planesIn(item.box, voxelZ, band.near, band.far);
          const columns = texelsIn(item.box.um.x0, voxelX, item.box.valid[2], cut.box[0], cut.box[1]);
          const rows = texelsIn(item.box.um.y0, voxelY, item.box.valid[1], cut.box[2], cut.box[3]);
          if (!texels || !planes || !columns || !rows) continue;
          layers.push(
            brickLayer(
              {
                id,
                texels: texels.channels,
                dims: item.box.dims,
                valid: item.box.valid,
                modelMatrix: matrixOf(source.levels[item.key.level]!, item.box),
                alpha: item.alpha,
                planes,
                columns,
                rows,
              },
              paint,
              source.dtype,
            ),
          );
        }
      }
      const counts = store.counts();
      lost = wanted.filter((k) => store!.gaveUp(brickId(k))).length;
      stats = {
        level: level?.index ?? null,
        wanted: wanted.length,
        ready: wanted.filter((k) => entries.get(brickId(k))?.state === "ready").length,
        drawn: layers.length,
        loading: counts.loading,
      };
      return layers;
    },

    /** The layers drawn over the volume, with the flat cells swapped for discs at depth once the view tilts. */
    placeCells(over: Layer[], cells: () => readonly CellPoint[], c: Camera, size: Size, active: boolean): Layer[] {
      const cue = tiltFor(spanUm(c, size), policy(active)).pitch / MAX_PITCH;
      // Before the volume opens the cells stay on the top face, through the same layer.
      const top = source?.levels[0];
      const zTopUm = top?.zTopUm ?? 0;
      const depth = { ...(top ? bandDepth(top) : { near: 0, far: 0 }), cue: source ? cue : 0 };
      return over.flatMap((layer) => {
        if (layer.id !== "landmarks-points") return [layer];
        const shape = top ? shapeLayer(layer, cells, c, size, active, depth) : null;
        shapesDrawn = !!shape;
        const discs = cellDiscs(layer, cells(), zTopUm, depth, cuts());
        // The discs stay, hidden: a layer that leaves and returns strands its GPU vertex array.
        return shape ? [discs.clone({ visible: !shape.covers }), shape.layer] : [discs];
      });
    },

    /** Whether the last frame drew cells as shapes (else discs). */
    shapesDrawn: () => shapesDrawn,

    /**
     * The layers under the volume. The flat max projection is the overview and the stand-in
     * while bricks load; once every brick is in, it would only flatten the volume from behind.
     */
    fadeUnder(under: Layer[], c: Camera, size: Size, active: boolean): Layer[] {
      if (!stats.wanted || stats.ready < stats.wanted) return under;
      const { volume: strength } = tiltFor(spanUm(c, size), policy(active));
      return under.map((layer) =>
        layer.id === "map-image-backdrop" ? layer.clone({ opacity: 1 - strength } as Partial<Layer["props"]>) : layer,
      );
    },

    stats: (): BrickStats => ({ ...stats }),

    status(): VolumeStatus {
      if (openError) return { state: "error", message: openError };
      if (lost) return { state: "error", message: "Part of the volume did not load. Zoom out and back to retry." };
      return stats.ready < stats.wanted ? { state: "loading" } : null;
    },

    dispose() {
      disposed = true;
      store?.dispose();
      store = null;
      source = null;
    },
  };
}

export type UnifiedView = ReturnType<typeof createUnifiedView>;
