import { Matrix4 } from "@math.gl/core";

import type { ImageChannelRow } from "@/widgets/landmarks/use-landmarks-model";
import { CUBE_EXTENSIONS, CUBE_EXTENSIONS_MULTI } from "@/widgets/volume-cube/cell-lut-extension";
import { cubeImageChannels } from "@/widgets/volume-cube/image-channels";
import { CubeXR3DLayer } from "@/widgets/volume-cube/image-volume";
import { DEFAULT_RENDER, type RenderSettings } from "@/widgets/volume-cube/palettes";
import { tintPalette } from "@/widgets/volume-cube/tint-palette";

/**
 * One brick on the GPU: the cube's raycaster (uploads at native dtype, same
 * shader and look) over one zarr chunk. The channels of a chunk are slices of
 * one buffer, and an all-zero chunk has equal channel sums, so the cube's
 * dropped-channel guard does not apply.
 */
export class BrickXR3DLayer extends CubeXR3DLayer {
  static override layerName = "BrickXR3DLayer";

  protected override assertDistinctChannels(): void {}

  /** A brick's texels outlive its layer: zooming back in uploads them again. BrickStore budgets them. */
  protected override releaseUploaded(): void {}

  /**
   * Bricks come and go as the view moves, so their GPU leftovers must go too:
   * luma 9.2's Texture.destroy keeps the texture's sampler and view, and
   * Model.destroy keeps its vertex array (seen in luma's resource counts).
   */
  finalizeState(context: unknown): void {
    type Owned = { sampler?: { destroy(): void }; view?: { destroy(): void } } | null | undefined;
    const state = this.state as Record<string, unknown> & {
      textures?: Record<string, Owned> | null;
      paletteTexture?: Owned;
      channelPaletteTextures?: Owned[] | null;
      model?: { vertexArray?: { destroy(): void } } | null;
    };
    const owned = [...Object.values(state.textures ?? {}), state.paletteTexture, ...(state.channelPaletteTextures ?? [])];
    for (const t of owned) {
      t?.sampler?.destroy();
      t?.view?.destroy();
    }
    state.model?.vertexArray?.destroy();
    (CubeXR3DLayer.prototype as unknown as { finalizeState(c: unknown): void }).finalizeState.call(this, context);
  }
}

/** How every brick draws: which channels, their contrast and tint, and the cube's render settings. */
export type BrickLook = {
  channels: readonly { index: number; contrast: [number, number]; tint: string }[];
  render: RenderSettings;
  /** Maximum intensity along the ray, across bricks too. */
  mip: boolean;
};

/** What one brick layer needs: texels per chunk channel (z, y, x order), its shape, and where it sits. */
export type BrickDraw = {
  id: string;
  /** One texel array per channel of the chunk, indexed by the channel's index. */
  texels: readonly ArrayBufferView[];
  /** Texture shape (z, y, x): the chunk's shape, padding included. */
  dims: readonly [number, number, number];
  /** Voxels holding data (z, y, x); the rest of an edge chunk is fill. */
  valid: readonly [number, number, number];
  modelMatrix: Matrix4;
  /** Texel columns and rows to draw (the x/y cut). */
  columns: [number, number];
  rows: [number, number];
  /** Texel planes to draw (see `planesIn`). */
  planes: [number, number];
  /** 0..1, multiplies the ray's coverage (crossfades). */
  alpha: number;
};

/**
 * Over-compositing, back to front: the ray's colour is premultiplied by its own
 * coverage and src-alpha weights it again, which is the cube's look over black.
 * No depth test or write, so coplanar map layers drawn after win. The brick
 * matrix mirrors z (depth grows away from the camera), which flips winding;
 * culling "back" keeps the far faces, like Viv's cull-front on an unmirrored box.
 */
const BRICK_PARAMETERS = {
  depthCompare: "always",
  depthWriteEnabled: false,
  cullMode: "back",
  blend: true,
  blendColorOperation: "add",
  blendColorSrcFactor: "src-alpha",
  blendColorDstFactor: "one-minus-src-alpha",
  blendAlphaOperation: "add",
  blendAlphaSrcFactor: "one",
  blendAlphaDstFactor: "one-minus-src-alpha",
} as const;

/** MIP keeps the brightest of the bricks along a ray, as one brick does along its own. */
const MIP_PARAMETERS = {
  ...BRICK_PARAMETERS,
  blendColorOperation: "max",
  blendColorSrcFactor: "one",
  blendColorDstFactor: "one",
} as const;

const IDENTITY = new Matrix4();
const WHITE: [number, number, number] = [255, 255, 255];

/** Viv compares `channelData.data` by identity: one payload per brick and channel selection. */
const payloads = new WeakMap<readonly ArrayBufferView[], { key: string; payload: object }>();

function channelPayload(d: BrickDraw, look: BrickLook) {
  const key = look.channels.map((c) => c.index).join(",");
  const hit = payloads.get(d.texels);
  if (hit && hit.key === key) return hit.payload;
  const [depth, height, width] = d.dims;
  const payload = { data: look.channels.map((c) => d.texels[c.index]!), width, height, depth };
  payloads.set(d.texels, { key, payload });
  return payload;
}

/** `dtype` is Viv's texel type name ("Uint8", "Uint16", ...). */
export function brickLayer(d: BrickDraw, look: BrickLook, dtype: string): BrickXR3DLayer {
  const n = look.channels.length;
  const contrastLimits = look.channels.map((c) => c.contrast);
  return new BrickXR3DLayer({
    id: `brick-${d.id}-ch${n}`,
    channelData: channelPayload(d, look),
    dtype,
    physicalSizeScalingMatrix: IDENTITY,
    resolutionMatrix: IDENTITY,
    modelMatrix: d.modelMatrix,
    xSlice: d.columns,
    ySlice: d.rows,
    zSlice: d.planes,
    contrastLimits,
    cubeTraitContrast: contrastLimits,
    colors: look.channels.map(() => WHITE),
    channelsVisible: look.channels.map(() => true),
    selections: look.channels.map((c) => ({ c: c.index })),
    channelPalettes: look.channels.map((c) => tintPalette(c.tint)),
    render: look.render,
    imageMode: look.mip ? "mip" : "additive",
    showImage: true,
    cubeFade: d.alpha,
    clippingPlanes: [],
    extensions: n > 1 ? CUBE_EXTENSIONS_MULTI : CUBE_EXTENSIONS,
    pickable: false,
    parameters: look.mip ? MIP_PARAMETERS : BRICK_PARAMETERS,
  });
}

/** The look from the image channel rows (`_image_channels`): the cube's channels, tints and render defaults. */
export function brickLook(
  rows: readonly ImageChannelRow[],
  fallback: [number, number],
  { alpha, gamma, mip }: { alpha: number; gamma: number; mip: boolean },
): BrickLook {
  // The Image layer's default opacity (0.55) is the volume's default strength.
  const render = { ...DEFAULT_RENDER, imageAlpha: DEFAULT_RENDER.imageAlpha * (alpha / 0.55), imageGamma: gamma };
  return { channels: cubeImageChannels([...rows], null, fallback), render, mip };
}
