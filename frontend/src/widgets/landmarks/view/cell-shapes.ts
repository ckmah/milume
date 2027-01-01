import { type Layer, LayerExtension } from "@deck.gl/core";
import { SimpleMeshLayer } from "@deck.gl/mesh-layers";
import { Matrix4 } from "@math.gl/core";

import { decodeI32Base64 } from "@/widgets/landmarks/binary";
import { type CellMeshData, type CellMeshGeometry, cellMeshGeometry } from "@/widgets/volume-cube/cell-mesh";
import { type CellPolygons, cellMeshBuilder } from "@/widgets/volume-cube/cell-mesh-source";
import type { VolumeCommClient } from "@/widgets/volume-cube/volume-comm";

import type { CellPoint } from "./cell-discs";
import { CUT_BLOCK, CUT_TEST, CUT_UNIFORM_TYPES, type Cuts, keeps, OPEN_CUTS } from "./cuts";

/** Widest box (µm) meshed, around the focus; cells past it keep their discs. */
const MAX_BOX_UM = 700;
/** The meshed box is snapped to this grid, so a small pan builds nothing. */
const GRID_UM = 100;
const OPACITY = 0.6;
const LUT_W = 256;

type Box = [number, number, number, number];

const clipModule = {
  name: "viewCut",
  vs: `${CUT_BLOCK}\nuniform shapePlaceUniforms { vec3 origin; } shapePlace;\nout vec3 vShapeUm;`,
  fs: `${CUT_BLOCK}\nin vec3 vShapeUm;\n${CUT_TEST}`,
  uniformTypes: CUT_UNIFORM_TYPES,
} as const;

const placeModule = { name: "shapePlace", vs: "", uniformTypes: { origin: "vec3<f32>" } } as const;

/** Cuts the shapes as the image is cut, and drops cells the coloring leaves transparent. */
class ShapeClipExtension extends LayerExtension {
  static override extensionName = "ShapeClipExtension";

  override getShaders() {
    return {
      modules: [clipModule, placeModule],
      inject: {
        // Mesh z is µm up from the image's origin; depth runs down from the top face.
        "vs:#main-end": "vShapeUm = vec3(positions.xy + shapePlace.origin.xy, shapePlace.origin.z - positions.z);",
        "fs:#main-start": "if (!viewCutKeeps(vShapeUm)) discard;",
        "fs:DECKGL_FILTER_COLOR": "if (color.a < 0.004) discard;",
      },
    };
  }

  override draw(this: Layer): void {
    const { cuts, origin } = this.props as unknown as { cuts: Cuts; origin: number[] };
    for (const model of this.getModels()) {
      model.shaderInputs.setProps({ viewCut: cuts, shapePlace: { origin } });
    }
  }
}

const EXTENSIONS = [new ShapeClipExtension()];

type Owned = { sampler?: { destroy(): void }; view?: { destroy(): void } } | null | undefined;
const release = (t: Owned) => {
  t?.sampler?.destroy();
  t?.view?.destroy();
};

/** The shapes layer comes and goes with zoom, so it frees what luma 9.2 leaves behind (see BrickXR3DLayer). */
class ShapeMeshLayer extends SimpleMeshLayer {
  static override layerName = "ShapeMeshLayer";

  override updateState(params: never): void {
    const { props, oldProps } = params as unknown as { props: { texture: Owned }; oldProps: { texture?: Owned } };
    super.updateState(params);
    // A recolor or a moved range uploads a new texture: free the last one's leftovers.
    if (oldProps.texture && oldProps.texture !== props.texture) release(oldProps.texture);
  }

  override finalizeState(context: never): void {
    const state = this.state as { emptyTexture?: Owned; model?: { vertexArray?: { destroy(): void } } };
    release((this.props as unknown as { texture: Owned }).texture);
    release(state.emptyTexture);
    state.model?.vertexArray?.destroy();
    super.finalizeState(context);
  }
}

/**
 * One texel per cell, in the map's own cell color (table row order), so every coloring and focus
 * carries over. A cell `shown` refuses stays transparent.
 */
function colorTexture(mesh: CellMeshData, colors: Uint8Array | Uint8ClampedArray, shown: (row: number) => boolean): ImageData {
  const image = new ImageData(LUT_W, Math.ceil((mesh.ids.length + 1) / LUT_W));
  mesh.ids.forEach((id, k) => {
    if (id > 0 && shown(id - 1)) image.data.set(colors.subarray(4 * (id - 1), 4 * id), 4 * (k + 1));
  });
  return image;
}

/**
 * Cell shapes for the part of the map in view, built off the main thread from the
 * per-slice polygons. The last box's shapes stay up until the next ones arrive.
 */
export class CellShapes {
  private built: { box: Box; mesh: CellMeshData; geometry: CellMeshGeometry } | null = null;
  private asked = "";
  private texture: { key: string; mesh: CellMeshData; image: ImageData } | null = null;
  private rows: Int32Array | null = null;

  constructor(
    private comm: VolumeCommClient | null,
    private onChange: () => void,
  ) {}

  /** The shapes' layer around `focus`, and whether it covers all of `foot`; null when not built or no polygons. */
  layer(args: {
    cells: CellPolygons | undefined;
    rows: string;
    foot: { x0: number; x1: number; y0: number; y1: number };
    focus: [number, number];
    zTopUm: number;
    cue: number;
    cuts: Cuts;
    /** Cut whole cells by their centre (`points`, in the colors' row order) rather than slicing them. */
    centroid: { points: readonly CellPoint[]; zTopUm: number } | null;
    colors: { key: string; value: Uint8Array | Uint8ClampedArray };
  }): { layer: Layer; covers: boolean } | null {
    const { cells, foot, focus, zTopUm, cue, cuts, centroid, colors } = args;
    if (!cells || !args.rows || !this.comm || cue <= 0) return null;
    const reach = MAX_BOX_UM / 2;
    const box: Box = [
      Math.floor(Math.max(foot.x0, focus[0] - reach) / GRID_UM) * GRID_UM,
      Math.floor(Math.max(foot.y0, focus[1] - reach) / GRID_UM) * GRID_UM,
      Math.ceil(Math.min(foot.x1, focus[0] + reach) / GRID_UM) * GRID_UM,
      Math.ceil(Math.min(foot.y1, focus[1] + reach) / GRID_UM) * GRID_UM,
    ];
    this.build(cells, args.rows, box);
    const built = this.built;
    if (!built) return null;
    const [x0, y0, x1, y1] = built.box;
    const covers = foot.x0 >= x0 && foot.y0 >= y0 && foot.x1 <= x1 && foot.y1 <= y1;
    const key = centroid ? `${colors.key}|${cuts.box}|${cuts.band}` : colors.key;
    if (this.texture?.key !== key || this.texture.mesh !== built.mesh) {
      const shown = (row: number) => {
        const p = centroid?.points[row];
        return !p || keeps(cuts, p.x, p.y, Number.isFinite(p.z) ? centroid!.zTopUm - p.z! : cuts.band[0]);
      };
      this.texture = { key, mesh: built.mesh, image: colorTexture(built.mesh, colors.value, shown) };
    }
    const [ox, oy] = built.mesh.originUm;
    const layer = new ShapeMeshLayer({
      id: "unified-cell-shapes",
      data: [0],
      mesh: built.geometry as never,
      texture: this.texture.image,
      textureParameters: { minFilter: "nearest", magFilter: "nearest", mipmapFilter: "none" },
      getPosition: [0, 0, 0],
      // Mesh z is µm up from the image's origin; the view's z is depth below its top face.
      modelMatrix: new Matrix4().scale([1, 1, cue]).translate([ox, oy, zTopUm]).scale([1, 1, -1]),
      material: { ambient: 0.7, diffuse: 0.6, shininess: 1, specularColor: [0, 0, 0] },
      opacity: OPACITY,
      parameters: { depthCompare: "less-equal", depthWriteEnabled: true },
      extensions: EXTENSIONS,
      cuts: centroid ? OPEN_CUTS : cuts,
      origin: [ox, oy, zTopUm],
    } as never) as unknown as Layer;
    return { layer, covers };
  }

  private build(cells: CellPolygons, rows: string, box: Box) {
    const key = `${cells.url}|${box.join(",")}`;
    if (key === this.asked) return;
    this.asked = key;
    this.rows ??= decodeI32Base64(rows);
    cellMeshBuilder(cells, this.rows, this.comm!)
      .build(box)
      .then(
        (mesh) => {
          if (!mesh || key !== this.asked) return;
          this.built = { box, mesh, geometry: cellMeshGeometry(mesh) };
          this.onChange();
        },
        (err: unknown) => console.warn("cell shapes:", err),
      );
  }
}
