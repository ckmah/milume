import { type Layer, LayerExtension } from "@deck.gl/core";
import { Matrix4 } from "@math.gl/core";

import { CUT_BLOCK, CUT_TEST, CUT_UNIFORM_TYPES, type Cuts } from "./cuts";

/** A cell centroid in µm; `z` is its height in the volume. */
export type CellPoint = { x: number; y: number; z?: number };

/** Depths (µm below the top face) of the z range's near and far ends, and how tilted the view is (0..1). */
export type DiscDepth = { near: number; far: number; cue: number };

/** Opacity left to a disc at the far end of the z range in a fully tilted view. */
const FAR_ALPHA = 0.3;

const cutModule = {
  name: "viewCut",
  vs: `${CUT_BLOCK}\n${CUT_TEST}`,
  uniformTypes: CUT_UNIFORM_TYPES,
} as const;

const discDepthModule = {
  name: "discDepth",
  vs: `uniform discDepthUniforms { float near; float far; float cue; } discDepth;`,
  uniformTypes: { near: "f32", far: "f32", cue: "f32" },
} as const;

/** Fades discs with depth, and keeps hidden ones from writing depth. */
class DiscDepthExtension extends LayerExtension {
  static override extensionName = "DiscDepthExtension";

  override getShaders() {
    return {
      modules: [discDepthModule, cutModule],
      inject: {
        "vs:DECKGL_FILTER_COLOR": `
  float behind = clamp((geometry.worldPosition.z - discDepth.near) / max(discDepth.far - discDepth.near, 1.0), 0.0, 1.0);
  color.a *= mix(1.0, ${FAR_ALPHA.toFixed(2)}, behind * discDepth.cue);
`,
        // Cut discs leave the clip volume. `instancePositions` is (x, y, depth), whatever the tilt.
        "vs:#main-end": "if (!viewCutKeeps(instancePositions)) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);",
        "fs:DECKGL_FILTER_COLOR": `
  if (color.a < 0.004) discard;
`,
      },
    };
  }

  override draw(this: Layer): void {
    const model = (this.state as { model?: { shaderInputs: { setProps(p: object): void } } }).model;
    const { discDepth, cuts } = this.props as unknown as { discDepth: DiscDepth; cuts: Cuts };
    model?.shaderInputs.setProps({ discDepth, viewCut: cuts });
  }
}

const EXTENSIONS = [new DiscDepthExtension()];

const positions = new WeakMap<readonly CellPoint[], { zTopUm: number; buffer: Float32Array }>();

/** (x, y, depth below the volume's top face) per cell; a cell without a height stays on the top face. */
export function depthPositions(cells: readonly CellPoint[], zTopUm: number): Float32Array {
  const hit = positions.get(cells);
  if (hit && hit.zTopUm === zTopUm) return hit.buffer;
  const buffer = new Float32Array(cells.length * 3);
  cells.forEach((cell, i) => {
    buffer[3 * i] = cell.x;
    buffer[3 * i + 1] = cell.y;
    buffer[3 * i + 2] = Number.isFinite(cell.z) ? zTopUm - cell.z! : 0;
  });
  positions.set(cells, { zTopUm, buffer });
  return buffer;
}

/**
 * The map's cell layer as camera-facing discs at depth. It keeps one id and one
 * shader at every zoom (`cue` 0 is the flat map), so tilting allocates nothing.
 */
export function cellDiscs(flat: Layer, cells: readonly CellPoint[], zTopUm: number, discDepth: DiscDepth, cuts: Cuts): Layer {
  const data = flat.props.data as { length: number; attributes: Record<string, unknown> };
  const attributes = { ...data.attributes, getPosition: { value: depthPositions(cells, zTopUm), size: 3 } };
  return flat.clone({
    data: { length: data.length, attributes },
    modelMatrix: new Matrix4().scale([1, 1, discDepth.cue]),
    billboard: true,
    extensions: EXTENSIONS,
    parameters: { depthCompare: "less-equal", depthWriteEnabled: true },
    discDepth,
    cuts,
  } as Partial<Layer["props"]>);
}
