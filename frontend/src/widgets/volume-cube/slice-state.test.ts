import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { VIGNETTE_BAND, viewportEdgeFade } from "./slice-state.ts";

describe("viewportEdgeFade", () => {
  it("is 1 at the viewport centre", () => {
    assert.equal(viewportEdgeFade(0.5, 0.5), 1);
  });

  it("is near 0 at a viewport edge", () => {
    assert.ok(viewportEdgeFade(0, 0.5) < 0.02);
    assert.ok(viewportEdgeFade(0.5, 0) < 0.02);
    assert.ok(viewportEdgeFade(1, 0.5) < 0.02);
    assert.ok(viewportEdgeFade(0.5, 1) < 0.02);
  });

  it("sits between 0 and 1 in the mid-band", () => {
    const mid = viewportEdgeFade(VIGNETTE_BAND / 2, 0.5);
    assert.ok(mid > 0.05);
    assert.ok(mid < 0.95);
  });
});
