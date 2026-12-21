import { COORDINATE_SYSTEM } from "@deck.gl/core";
import { ScatterplotLayer } from "@deck.gl/layers";
import type { Matrix4 } from "@math.gl/core";

import { vivTag } from "./overlay-layers";
import { ViewportEdgeFadeExtension } from "./viewport-edge-fade";

/** One cell scatter point in map µm, coloured like the 2D layer. */
export type MapScatterPoint = {
  x: number;
  y: number;
  /** Absolute Z in µm along the volume stack; omit or non-finite for mid-stack fallback. */
  z?: number;
  color: [number, number, number, number];
  radius: number;
};

export type PlacedScatterPoint = {
  position: [number, number, number];
  color: MapScatterPoint["color"];
  radius: number;
};

type Pt = [number, number];
type Rect = { x0: number; x1: number; y0: number; y1: number };

/**
 * Place scatter points in the cube's world: `toWorld` maps map µm to pre-model
 * x, y; `rect` is the window's box there; `z` is world z (mid-stack).
 */
export function placeScatterPoints(
  points: MapScatterPoint[],
  toWorld: (p: Pt) => Pt,
  rect: Rect,
  zAt: (p: MapScatterPoint) => number,
  /** µm per pre-model world unit (level X voxel size), same as the 2D map uses for µm. */
  umPerWorld: number,
): PlacedScatterPoint[] {
  const rScale = umPerWorld > 0 ? 1 / umPerWorld : 1;
  const placed: PlacedScatterPoint[] = [];
  for (const p of points) {
    const [x, y] = toWorld([p.x, p.y]);
    if (x < rect.x0 || x > rect.x1 || y < rect.y0 || y > rect.y1) continue;
    placed.push({ position: [x, y, zAt(p)], color: p.color, radius: p.radius * rScale });
  }
  return placed;
}

/** Deck layers for placed scatter points, drawn inside the volume frame. */
export function scatterPointLayers(
  points: PlacedScatterPoint[],
  modelMatrix: Matrix4,
  viewId = "3d",
  fadeBand = 0,
) {
  if (!points.length) return [];
  return [
    new ScatterplotLayer<PlacedScatterPoint>({
      id: `cube-scatter-points${vivTag(viewId)}`,
      data: points,
      modelMatrix,
      coordinateSystem: COORDINATE_SYSTEM.CARTESIAN,
      getPosition: (d) => d.position,
      getFillColor: (d) => d.color,
      getRadius: (d) => d.radius,
      radiusUnits: "common",
      radiusMinPixels: 1.5,
      stroked: false,
      filled: true,
      billboard: true,
      pickable: false,
      parameters: { depthCompare: "less-equal" as const, depthWriteEnabled: true },
      extensions: fadeBand > 0 ? [new ViewportEdgeFadeExtension({ band: fadeBand })] : [],
    }),
  ];
}
