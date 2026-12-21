/**
 * The cut as a box in the meshes' window-relative µm. x and y always clip to the shown
 * cut (within the window, so cells never spill past the frame); z clips only on a side
 * that is cut, so an uncut stack keeps the half step the loft adds past its end slices.
 */
export type ClipBox = { lo: [number, number, number]; hi: [number, number, number] };

/** Extra clip the immersive cube passes; the preview leaves these at the defaults. */
export type ClipShade = {
  vigBand: number;
  planeCount: number;
  clipMode: number;
  planes: [number, number, number, number][];
};

const OPEN = 1e9;
/** Slack (µm) so a cut exactly on a slice plane keeps that plane's surface. */
const CLIP_EPS_UM = 1e-3;

const ZERO_PLANE: [number, number, number, number] = [0, 0, 0, 0];

export const OPEN_SHADE: ClipShade = {
  vigBand: 0,
  planeCount: 0,
  clipMode: 0,
  planes: [ZERO_PLANE, ZERO_PLANE, ZERO_PLANE, ZERO_PLANE, ZERO_PLANE, ZERO_PLANE],
};

/** `cut`: x0, x1, y0, y1, z0, z1 in µm, already clamped to the window and the stack. */
export function cellMeshClipBox(
  cut: readonly [number, number, number, number, number, number],
  stackZ: readonly [number, number],
  [ox, oy, oz]: readonly [number, number, number],
): ClipBox {
  return {
    lo: [cut[0] - ox, cut[2] - oy, cut[4] > stackZ[0] + CLIP_EPS_UM ? cut[4] - oz : -OPEN],
    hi: [cut[1] - ox, cut[3] - oy, cut[5] < stackZ[1] - CLIP_EPS_UM ? cut[5] - oz : OPEN],
  };
}

const BLOCK = `uniform cellMeshClipUniforms {
  vec3 lo;
  vec3 hi;
  float flipFacing;
  float frontMin;
  float backMin;
  float backPass;
  float vigBand;
  float planeCount;
  float clipMode;
  vec4 viewport;
  vec4 plane0;
  vec4 plane1;
  vec4 plane2;
  vec4 plane3;
  vec4 plane4;
  vec4 plane5;
} cellMeshClip;`;

export const cellMeshClipModule = {
  name: "cellMeshClip",
  uniformTypes: {
    lo: "vec3<f32>",
    hi: "vec3<f32>",
    flipFacing: "f32",
    frontMin: "f32",
    backMin: "f32",
    backPass: "f32",
    vigBand: "f32",
    planeCount: "f32",
    clipMode: "f32",
    viewport: "vec4<f32>",
    plane0: "vec4<f32>",
    plane1: "vec4<f32>",
    plane2: "vec4<f32>",
    plane3: "vec4<f32>",
    plane4: "vec4<f32>",
    plane5: "vec4<f32>",
  },
  defaultUniforms: {
    lo: [-OPEN, -OPEN, -OPEN],
    hi: [OPEN, OPEN, OPEN],
    flipFacing: 0,
    frontMin: 1,
    backMin: 1,
    backPass: 0,
    vigBand: 0,
    planeCount: 0,
    clipMode: 0,
    viewport: [0, 0, 1, 1],
    plane0: ZERO_PLANE,
    plane1: ZERO_PLANE,
    plane2: ZERO_PLANE,
    plane3: ZERO_PLANE,
    plane4: ZERO_PLANE,
    plane5: ZERO_PLANE,
  },
  vs: BLOCK,
  fs: `${BLOCK}
vec4 cellMeshPlaneAt(int i) {
  if (i == 0) return cellMeshClip.plane0;
  if (i == 1) return cellMeshClip.plane1;
  if (i == 2) return cellMeshClip.plane2;
  if (i == 3) return cellMeshClip.plane3;
  if (i == 4) return cellMeshClip.plane4;
  return cellMeshClip.plane5;
}
bool cellMeshPlaneClipped(vec3 p) {
  if (cellMeshClip.planeCount < 0.5) return false;
  bool anyKeep = false;
  bool allKeep = true;
  for (int i = 0; i < 6; i++) {
    if (float(i) >= cellMeshClip.planeCount) break;
    vec4 pl = cellMeshPlaneAt(i);
    bool keep = dot(pl.xyz, p) <= pl.w + ${CLIP_EPS_UM.toExponential()};
    anyKeep = anyKeep || keep;
    allKeep = allKeep && keep;
  }
  bool keep = cellMeshClip.clipMode > 0.5 ? anyKeep : allKeep;
  return !keep;
}
float cellMeshViewportFade() {
  if (cellMeshClip.vigBand <= 0.001) return 1.0;
  vec2 uv = (gl_FragCoord.xy - cellMeshClip.viewport.xy) / max(cellMeshClip.viewport.zw, vec2(1e-4));
  float band = cellMeshClip.vigBand;
  return smoothstep(0.0, band, uv.x) * smoothstep(0.0, band, 1.0 - uv.x)
    * smoothstep(0.0, band, uv.y) * smoothstep(0.0, band, 1.0 - uv.y);
}
bool cellMeshClipped(vec3 p) {
  return any(lessThan(p, cellMeshClip.lo - ${CLIP_EPS_UM.toExponential()})) || any(greaterThan(p, cellMeshClip.hi + ${CLIP_EPS_UM.toExponential()})) || cellMeshPlaneClipped(p);
}`,
} as const;
