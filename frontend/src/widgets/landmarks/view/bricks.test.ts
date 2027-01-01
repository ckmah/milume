import assert from "node:assert/strict";
import { test } from "node:test";

import type { Footprint } from "./camera";
import { texelsIn,
  type BrickEntry,
  type BrickKey,
  type LevelGeom,
  FADE_MS,
  brickBox,
  brickId,
  brickModelMatrix,
  bricksFor,
  drawOrder,
  drawPlan,
  levelFor,
  planesIn,
  retain,
  ringFor,
} from "./bricks";

/** The harness fixture's `images/mosaic` pyramid: s0 750² x 64 at 1 µm, chunks of 128² x full z. */
const LEVELS: LevelGeom[] = [
  { index: 0, shape: [64, 750, 750], chunk: [64, 128, 128], voxelUm: [1, 1, 1], originUm: [0, 0, 0], zTopUm: 64 },
  { index: 1, shape: [32, 375, 375], chunk: [32, 128, 128], voxelUm: [2, 2, 2], originUm: [0, 0, 0], zTopUm: 64 },
  { index: 2, shape: [16, 187, 187], chunk: [16, 128, 128], voxelUm: [4, 750 / 187, 750 / 187], originUm: [0, 0, 0], zTopUm: 64 },
];

const square = (cx: number, cy: number, side: number, depth = 64): Footprint => ({
  x0: cx - side / 2,
  x1: cx + side / 2,
  y0: cy - side / 2,
  y1: cy + side / 2,
  depth0: 0,
  depth1: depth,
});

test("the level: finest useful voxel, coarser when the budget is tight, none past the coarsest", () => {
  const foot = square(375, 375, 300);
  assert.equal(levelFor(LEVELS, 800 / 300, foot)?.index, 0);
  const s0Chunk = 64 * 128 * 128;
  assert.equal(levelFor(LEVELS, 800 / 300, foot, 12 * s0Chunk)?.index, 1);
  assert.equal(levelFor(LEVELS, 0.5, foot)?.index, 1, "s0 voxels under 0.75 px are wasted");
  assert.equal(levelFor(LEVELS, 0.1, foot)?.index, 2);
  assert.equal(levelFor(LEVELS, 800 / 300, foot, 16 * 128 * 128 - 1), null, "under one s2 chunk");
});

test("bricks for a footprint: the chunks it touches, nearest the focus first", () => {
  const keys = bricksFor(LEVELS[0]!, square(375, 375, 300), [375, 375]);
  assert.equal(keys.length, 16);
  assert.deepEqual(keys[0], { level: 0, cz: 0, cy: 2, cx: 2 });
  const corners = keys.slice(-4).map((k) => `${k.cy},${k.cx}`).sort();
  assert.deepEqual(corners, ["1,1", "1,4", "4,1", "4,4"]);
  assert.equal(bricksFor(LEVELS[0]!, square(-500, -500, 100), [0, 0]).length, 0, "off the volume");
});

test("an edge brick knows its padding, and its matrix puts texels on its µm box with depth mirrored", () => {
  const box = brickBox(LEVELS[0]!, { level: 0, cz: 0, cy: 5, cx: 5 });
  assert.deepEqual(box.valid, [64, 110, 110]);
  assert.deepEqual(box.dims, [64, 128, 128]);
  assert.deepEqual(box.um, { x0: 640, x1: 750, y0: 640, y1: 750, depth0: 0, depth1: 64 });
  const m = brickModelMatrix(LEVELS[0]!, box);
  assert.deepEqual(Array.from(m.transformPoint([0, 0, 0])), [640, 640, 64], "plane 0 is the deepest");
  assert.deepEqual(Array.from(m.transformPoint([110, 110, 64])), [750, 750, 0], "the last plane is the top face");
});

function entry(level: LevelGeom, key: BrickKey, state: BrickEntry["state"], readyAt = 0): [string, BrickEntry] {
  return [brickId(key), { box: brickBox(level, key), state, lastWanted: 0, readyAt, bytes: 1 }];
}

/** Every wanted brick's centre lies in exactly `n` drawn boxes. */
function coverCount(plan: ReturnType<typeof drawPlan>, wanted: BrickKey[]) {
  return wanted.map((k) => {
    const b = brickBox(LEVELS[k.level]!, k).um;
    const [x, y] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    return plan.filter((d) => {
      const u = brickBox(LEVELS[d.key.level]!, d.key).um;
      return u.x0 <= x && x <= u.x1 && u.y0 <= y && y <= u.y1;
    }).length;
  });
}

test("coarse to fine: the coarse brick stands in until every child it covers is ready, then they crossfade", () => {
  const wanted = bricksFor(LEVELS[0]!, square(256, 256, 200), [256, 256]);
  const parent = { level: 1, cz: 0, cy: 1, cx: 1 };
  const entries = new Map([entry(LEVELS[1]!, parent, "ready", 0)]);
  for (const k of wanted.slice(0, -1)) entries.set(...entry(LEVELS[0]!, k, "ready", 1000));
  entries.set(...entry(LEVELS[0]!, wanted.at(-1)!, "loading"));

  const waiting = drawPlan(wanted, entries, 5000, LEVELS);
  assert.ok(waiting.every((d) => entries.get(brickId(d.key))?.state === "ready"), "only ready bricks draw");
  assert.ok(waiting.some((d) => brickId(d.key) === brickId(parent) && d.alpha === 1));

  entries.set(...entry(LEVELS[0]!, wanted.at(-1)!, "ready", 5000));
  const mid = drawPlan(wanted, entries, 5000 + FADE_MS / 2, LEVELS);
  const parentAlpha = mid.find((d) => brickId(d.key) === brickId(parent))!.alpha;
  const childAlpha = mid.find((d) => d.key.level === 0)!.alpha;
  assert.ok(Math.abs(parentAlpha + childAlpha - 1) < 1e-9, "the fade sums to 1");

  const done = drawPlan(wanted, entries, 5000 + FADE_MS, LEVELS);
  assert.ok(done.every((d) => d.key.level === 0 && d.alpha === 1));
  assert.deepEqual(coverCount(done, wanted), wanted.map(() => 1), "each wanted brick drawn exactly once");
});

test("fine to coarse: ready finer bricks stand in for a coarse brick until it is ready", () => {
  const coarse = { level: 1, cz: 0, cy: 0, cx: 0 };
  const kids = [0, 1].flatMap((cy) => [0, 1].map((cx) => ({ level: 0, cz: 0, cy, cx })));
  const entries = new Map(kids.map((k) => entry(LEVELS[0]!, k, "ready", 0)));
  entries.set(...entry(LEVELS[1]!, coarse, "loading"));
  const before = drawPlan([coarse], entries, 1000, LEVELS);
  assert.deepEqual(before.map((d) => brickId(d.key)).sort(), kids.map(brickId).sort());
  entries.set(...entry(LEVELS[1]!, coarse, "ready", 1000));
  const after = drawPlan([coarse], entries, 1000 + FADE_MS, LEVELS);
  assert.deepEqual(after, [{ key: coarse, alpha: 1 }]);
});

test("with no stand-in a ready brick fades in over the map", () => {
  const k = { level: 0, cz: 0, cy: 0, cx: 0 };
  const entries = new Map([entry(LEVELS[0]!, k, "ready", 100)]);
  assert.equal(drawPlan([k], entries, 100 + FADE_MS / 4, LEVELS)[0]!.alpha, 0.25);
  assert.equal(drawPlan([k], new Map([entry(LEVELS[0]!, k, "loading")]), 1e6, LEVELS).length, 0);
});

/** The boxes a ray from `eye` along `dir` passes through, in the order it meets them. */
function hitsAlong(boxes: ReturnType<typeof brickBox>[], eye: number[], dir: number[]) {
  const hits: { i: number; t: number }[] = [];
  boxes.forEach((b, i) => {
    const lo = [b.um.x0, b.um.y0, b.um.depth0];
    const hi = [b.um.x1, b.um.y1, b.um.depth1];
    let t0 = 0;
    let t1 = Infinity;
    for (let a = 0; a < 3; a++) {
      const ta = (lo[a]! - eye[a]!) / dir[a]!;
      const tb = (hi[a]! - eye[a]!) / dir[a]!;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (t0 < t1) hits.push({ i, t: t0 });
  });
  return hits.sort((a, b) => a.t - b.t).map((h) => h.i);
}

test("draw order is back to front along every ray, from an eye in each octant", () => {
  const level: LevelGeom = { ...LEVELS[0]!, shape: [192, 384, 384], chunk: [64, 128, 128] };
  const items: { box: ReturnType<typeof brickBox> }[] = [];
  for (let cz = 0; cz < 3; cz++) for (let cy = 0; cy < 3; cy++) for (let cx = 0; cx < 3; cx++) {
    items.push({ box: brickBox({ ...level, zTopUm: 192 }, { level: 0, cz, cy, cx }) });
  }
  let rng = 7;
  const rand = () => ((rng = (rng * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const eye: [number, number, number] = [192 + sx * 500, 192 + sy * 500, 96 + sz * 400];
    const order = drawOrder(items, eye);
    const rank = new Map(order.map((it, r) => [it, r]));
    for (let n = 0; n < 400; n++) {
      const aim = [192 + rand() * 192, 192 + rand() * 192, 96 + rand() * 96];
      const dir = aim.map((v, a) => v - eye[a]!);
      const along = hitsAlong(items.map((it) => it.box), eye, dir).map((i) => rank.get(items[i]!)!);
      for (let j = 1; j < along.length; j++) assert.ok(along[j - 1]! > along[j]!, `octant ${sx},${sy},${sz}`);
    }
  }
});

test("residency keeps every wanted brick and evicts the least recently wanted first", () => {
  const k = (cx: number) => ({ level: 0, cz: 0, cy: 0, cx });
  const entries = new Map<string, BrickEntry>();
  [5, 1, 4, 2, 3].forEach((t, cx) => {
    const [id, e] = entry(LEVELS[0]!, k(cx), "ready");
    entries.set(id, { ...e, lastWanted: t, bytes: 10 });
  });
  const wanted = new Set([brickId(k(1))]);
  const keep = retain(entries, wanted, 30);
  assert.deepEqual([...keep].sort(), [k(0), k(1), k(2)].map(brickId).sort());
  assert.ok(retain(entries, new Set(entries.keys()), 0).size === 5, "never evicts a wanted brick");
});

test("planesIn: plane 0 is the brick's deepest, and a brick outside the range draws nothing", () => {
  const box = { um: { x0: 0, x1: 1, y0: 0, y1: 1, depth0: 16, depth1: 32 }, valid: [32, 1, 1] } as unknown as Parameters<typeof planesIn>[0];
  assert.deepEqual(planesIn(box, 0.5, 20, 30), [4, 24]);
  assert.deepEqual(planesIn(box, 0.5, 0, 100), [0, 32]);
  assert.equal(planesIn(box, 0.5, 40, 50), null);
});

test("ringFor: the bricks around the view, within what the budget leaves", () => {
  const level: LevelGeom = { index: 0, shape: [16, 320, 320], chunk: [16, 64, 64], voxelUm: [1, 1, 1], originUm: [0, 0, 0], zTopUm: 16 };
  const foot: Footprint = { x0: 130, x1: 180, y0: 130, y1: 180, depth0: 0, depth1: 16 };
  const wanted = bricksFor(level, foot, [160, 160]);
  const ring = ringFor(level, foot, [160, 160], wanted);
  assert.equal(wanted.length, 1);
  assert.equal(ring.length, 8);
  assert.ok(!ring.map(brickId).includes(brickId(wanted[0]!)));
  assert.equal(ringFor(level, foot, [160, 160], wanted, 3 * 16 * 64 * 64).length, 2);
});

test("an x or y cut trims a brick to the texels inside it", () => {
  assert.deepEqual(texelsIn(100, 2, 10, 104, 1000), [2, 10]);
  assert.equal(texelsIn(100, 2, 10, 200, 300), null);
});
