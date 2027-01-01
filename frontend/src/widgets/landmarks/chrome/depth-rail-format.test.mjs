import assert from "node:assert/strict";
import test from "node:test";

import { formatRange } from "./depth-rail-format.ts";

test("formatRange rounds to whole µm and spells out negative ranges", () => {
  assert.equal(formatRange(51.7, 72.04), "52–72 µm");
  assert.equal(formatRange(-5414.2, -4965), "-5414 to -4965 µm");
});
