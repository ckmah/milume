import { OrbitView, OrbitViewport, OrthographicController } from "@deck.gl/core";

import { groundAt, type Pose, type Size } from "./camera";

/** Perspective field of view (degrees); the Inspect cube uses the same. */
export const FOVY = 50;

/**
 * deck's OrbitViewport, read as a map. A pixel-only `unproject([x, y])` returns
 * the point on the map plane (z = 0) at any pitch, where the stock viewport
 * returns a point on the camera-parallel plane through the target. The engine's
 * picking, drawing and wheel anchor keep their "point on the map" meaning.
 */
export class MapViewport extends OrbitViewport {
  override unproject(xyz: number[], opts?: { topLeft?: boolean }): [number, number, number] {
    if (xyz.length > 2 && Number.isFinite(xyz[2])) return super.unproject(xyz, opts);
    const py = opts?.topLeft === false ? this.height - xyz[1]! : xyz[1]!;
    const [x, y] = groundAt({ unproject: (p) => super.unproject(p) }, xyz[0]!, py);
    return [x, y, 0];
  }

  /** Target that puts map point `coords` under `pixel`; the pose is translation-invariant, so this is exact. */
  override panByPosition(coords: number[], pixel: number[]): { target: [number, number, number] } {
    const [gx, gy] = this.unproject(pixel);
    const t = this.target;
    return { target: [t[0] + coords[0]! - gx, t[1] + coords[1]! - gy, 0] };
  }
}

/** The viewport deck would make for this pose (wheel anchoring computes the next pose before deck draws it). */
export function mapViewportFor(pose: Pose, size: Size): MapViewport {
  return new MapViewport({ ...pose, ...size, fovy: FOVY, orbitAxis: "Z" });
}

/**
 * The map's one view: perspective (so it can tilt) with a top-down pose that
 * draws z = 0 exactly like the OrthographicView it replaces (rotationX -90,
 * orbit axis Z: x right, y down, depth into the screen). Drag pans on the map
 * plane through the orthographic controller; the engine owns the wheel.
 */
export class MapView extends OrbitView {
  constructor(props: ConstructorParameters<typeof OrbitView>[0] = {}) {
    super({ fovy: FOVY, orbitAxis: "Z", ...props });
  }

  override getViewportType() {
    return MapViewport as unknown as ReturnType<OrbitView["getViewportType"]>;
  }

  override get ControllerType() {
    return OrthographicController as unknown as OrbitView["ControllerType"];
  }
}
