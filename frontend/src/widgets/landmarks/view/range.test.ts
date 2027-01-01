import assert from "node:assert/strict";
import test from "node:test";

import { resizeRange, slideRange } from "./range";

test("sliding past an end stops there and keeps the width", () => {
  assert.deepEqual(slideRange([10, 30], 100, [0, 50]), [30, 50]);
  assert.deepEqual(slideRange([10, 30], -100, [0, 50]), [0, 20]);
});

test("one end stops short of the other, which stays put", () => {
  assert.deepEqual(resizeRange([10, 30], 0, 40, [0, 50]), [25, 30]);
  assert.deepEqual(resizeRange([10, 30], 1, 2, [0, 50]), [10, 15]);
  assert.deepEqual(resizeRange([10, 30], 1, 99, [0, 50]), [10, 50]);
});
