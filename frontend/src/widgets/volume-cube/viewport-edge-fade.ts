import { LayerExtension, type Layer } from "@deck.gl/core";

const viewportEdgeFadeModule = {
  name: "viewportEdgeFade",
  uniformTypes: {
    band: "f32",
    viewport: "vec4<f32>",
  },
  defaultUniforms: {
    band: 0,
    viewport: [0, 0, 1, 1],
  },
  fs: `\
uniform viewportEdgeFadeUniforms {
  float band;
  vec4 viewport;
} viewportEdgeFade;

float viewportEdgeFadeFactor() {
  if (viewportEdgeFade.band <= 0.001) return 1.0;
  vec2 uv = (gl_FragCoord.xy - viewportEdgeFade.viewport.xy) / max(viewportEdgeFade.viewport.zw, vec2(1e-4));
  float band = viewportEdgeFade.band;
  return smoothstep(0.0, band, uv.x) * smoothstep(0.0, band, 1.0 - uv.x)
    * smoothstep(0.0, band, uv.y) * smoothstep(0.0, band, 1.0 - uv.y);
}
`,
} as const;

export class ViewportEdgeFadeExtension extends LayerExtension<{ band: number }> {
  static extensionName = "ViewportEdgeFadeExtension";

  getShaders() {
    return {
      modules: [viewportEdgeFadeModule],
      inject: {
        "fs:DECKGL_FILTER_COLOR": "color.a *= viewportEdgeFadeFactor();",
      },
    };
  }

  draw(this: Layer, _params: unknown, extension: ViewportEdgeFadeExtension) {
    const gl = this.context.gl;
    const viewport = Array.from(gl.getParameter(gl.VIEWPORT) as Int32Array);
    this.setShaderModuleProps({
      viewportEdgeFade: { band: extension.opts?.band ?? 0, viewport },
    });
  }
}
