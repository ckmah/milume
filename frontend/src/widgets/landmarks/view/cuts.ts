/**
 * What the view cuts away, in µm with z as depth below the top face: an x/y box
 * (the `volume_cut` trait) and the z range. Bricks, discs and shapes all read
 * this one value.
 */
export type Cuts = {
  /** [x0, x1, y0, y1] */
  box: [number, number, number, number];
  /** [near, far] depth */
  band: [number, number];
};

export const NO_BOX: Cuts["box"] = [-1e9, 1e9, -1e9, 1e9];
export const OPEN_CUTS: Cuts = { box: NO_BOX, band: [-1e9, 1e9] };

export function cutsFor(volumeCut: readonly number[] | undefined, band: Cuts["band"]): Cuts {
  return { box: volumeCut && volumeCut.length >= 4 ? (volumeCut.slice(0, 4) as Cuts["box"]) : NO_BOX, band };
}

/** Whether a point survives the cuts; the shaders' `viewCutKeeps` is the same test. */
export function keeps({ box, band }: Cuts, x: number, y: number, depth: number): boolean {
  return x >= box[0] && x <= box[1] && y >= box[2] && y <= box[3] && depth >= band[0] && depth <= band[1];
}

export const CUT_UNIFORM_TYPES = { box: "vec4<f32>", band: "vec2<f32>" } as const;

export const CUT_BLOCK = `uniform viewCutUniforms { vec4 box; vec2 band; } viewCut;`;

/** `um` is (x, y, depth). */
export const CUT_TEST = `bool viewCutKeeps(vec3 um) {
  return um.x >= viewCut.box.x && um.x <= viewCut.box.y && um.y >= viewCut.box.z && um.y <= viewCut.box.w
    && um.z >= viewCut.band.x && um.z <= viewCut.band.y;
}`;
