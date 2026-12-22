import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_ATTEMPTS, BrickStore } from "./brick-store";
import type { LevelGeom } from "./bricks";
import type { VolumeSource } from "./volume-source";

const level: LevelGeom = { index: 0, shape: [8, 8, 8], chunk: [8, 8, 8], voxelUm: [1, 1, 1], originUm: [0, 0, 0], zTopUm: 8 };
const key = { level: 0, cz: 0, cy: 0, cx: 0 };
const settle = () => new Promise((r) => setImmediate(r));

test("a failed brick is asked for again after a wait, a limited number of times", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const source = { levels: [level], dtype: "Uint8", read: () => (reads++, Promise.reject(new Error("no"))) } as VolumeSource;
  const store = new BrickStore(source, () => {});

  store.want([key], performance.now());
  await settle();
  store.want([key], performance.now());
  assert.equal(reads, 1, "not before the wait is over");

  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
    store.want([key], performance.now() + 60_000);
    await settle();
  }
  assert.equal(reads, MAX_ATTEMPTS);
  assert.equal(store.counts().failed, 1);
  store.dispose();
});
