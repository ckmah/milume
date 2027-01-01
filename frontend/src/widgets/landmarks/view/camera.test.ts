import assert from "node:assert/strict";
import { test } from "node:test";

// deck's package entry pulls in luma's WGSL reflection, which node cannot load; the
// viewports are plain math, so the test imports them from deck's dist directly.
import OrbitViewport from "../../../../node_modules/@deck.gl/core/dist/viewports/orbit-viewport.js";
import OrthographicViewport from "../../../../node_modules/@deck.gl/core/dist/viewports/orthographic-viewport.js";

import {
  type Camera,
  type Pose,
  type Size,
  ZOOM_POLICY,
  FLAT_POLICY,
  footprintOf,
  groundAt,
  poseFor,
  spanUm,
  tiltFor,
  zoomAbout,
} from "./camera";

const SIZE: Size = { width: 866, height: 818 };

function orbit(pose: Pose, size: Size = SIZE) {
  return new OrbitViewport({ ...pose, ...size, fovy: 50, orbitAxis: "Z" });
}

function ortho(c: Camera, size: Size = SIZE) {
  return new OrthographicViewport({ ...size, target: [c.x, c.y, 0], zoom: c.zoom, flipY: true });
}

/** A camera whose view spans `span` µm on the shorter side. */
function cameraAt(span: number, x = 375, y = 375): Camera {
  return { x, y, zoom: Math.log2(Math.min(SIZE.width, SIZE.height) / span), orbit: 0 };
}

test("zoomed out, the pose draws the map plane exactly like the orthographic view", () => {
  for (const span of [783, 700, 1500]) {
    const c = cameraAt(span, 380, 370);
    const pose = poseFor(c, SIZE);
    assert.equal(pose.rotationX, -90);
    assert.equal(pose.rotationOrbit, 0);
    const a = orbit(pose);
    const b = ortho(c);
    for (const p of [[380, 370, 0], [22, 22, 0], [729, 729, 0], [100, 700, 0]]) {
      const pa = a.project(p);
      const pb = b.project(p);
      assert.ok(Math.abs(pa[0]! - pb[0]!) < 1e-6 && Math.abs(pa[1]! - pb[1]!) < 1e-6, `${p} at span ${span}`);
    }
  }
});

test("the policy leans from flat to the cube's iso as the view narrows, and only that way", () => {
  assert.deepEqual(tiltFor(2000), { pitch: 0, orbit: 0, volume: 0 });
  const iso = tiltFor(100);
  assert.equal(iso.pitch, 35);
  assert.equal(iso.orbit, 0, "pitch only: the map never twists");
  assert.equal(iso.volume, 1);
  let prev = tiltFor(800);
  for (let span = 790; span >= 250; span -= 10) {
    const t = tiltFor(span);
    assert.ok(t.pitch >= prev.pitch && t.orbit >= prev.orbit && t.volume >= prev.volume, `monotone at ${span}`);
    prev = t;
  }
  assert.equal(tiltFor(425).pitch, 0, "the volume fades in before the camera leans");
  assert.ok(tiltFor(425).volume > 0 && tiltFor(425).volume < 1);
  assert.deepEqual(tiltFor(100, FLAT_POLICY), { pitch: 0, orbit: 0, volume: 0 });
});

test("the span is the shorter side in µm", () => {
  assert.equal(spanUm({ x: 0, y: 0, zoom: 1, orbit: 0 }, { width: 800, height: 400 }), 200);
});

test("groundAt inverts project on the map plane, flat and tilted", () => {
  for (const span of [783, 400, 300, 80]) {
    const vp = orbit(poseFor(cameraAt(span), SIZE));
    for (const [px, py] of [[10, 20], [433, 409], [850, 800], [0, 818]] as const) {
      const [x, y] = groundAt(vp, px, py);
      const back = vp.project([x, y, 0]);
      assert.ok(Math.abs(back[0]! - px) < 1e-6 && Math.abs(back[1]! - py) < 1e-6, `${px},${py} at ${span}`);
    }
  }
});

test("wheel zoom keeps the map point under the cursor fixed, at every pitch it passes", () => {
  const ptr: [number, number] = [700, 150];
  let c = cameraAt(900, 300, 420);
  const anchor = groundAt(orbit(poseFor(c, SIZE)), ...ptr);
  while (spanUm(c, SIZE) > 60) {
    c = zoomAbout(c, SIZE, c.zoom + 0.1, ptr, orbit);
    const pose = poseFor(c, SIZE);
    const [px, py] = orbit(pose).project([anchor[0], anchor[1], 0]);
    assert.ok(Math.hypot(px! - ptr[0], py! - ptr[1]) < 1e-6, `anchor drifted at pitch ${-90 - pose.rotationX}`);
  }
});

test("the footprint at pitch 0 and depth 0 is the orthographic viewport box", () => {
  const c = cameraAt(783, 380, 370);
  const f = footprintOf(orbit(poseFor(c, SIZE)), SIZE);
  const half = (n: number) => n / 2 / 2 ** c.zoom;
  const expected = { x0: 380 - half(SIZE.width), x1: 380 + half(SIZE.width), y0: 370 - half(SIZE.height), y1: 370 + half(SIZE.height) };
  for (const k of ["x0", "x1", "y0", "y1"] as const) assert.ok(Math.abs(f[k] - expected[k]) < 1e-6, k);
});

test("tilted, the footprint covers every pixel's map point and the deeper plane", () => {
  const c = cameraAt(300);
  const vp = orbit(poseFor(c, SIZE));
  const f = footprintOf(vp, SIZE, 64);
  for (let px = 0; px <= SIZE.width; px += SIZE.width / 8) {
    for (let py = 0; py <= SIZE.height; py += SIZE.height / 8) {
      for (const z of [0, 32, 64]) {
        const a = vp.unproject([px, py, 0]);
        const b = vp.unproject([px, py, 1]);
        const t = (z - a[2]!) / (b[2]! - a[2]!);
        const x = a[0]! + (b[0]! - a[0]!) * t;
        const y = a[1]! + (b[1]! - a[1]!) * t;
        assert.ok(x >= f.x0 - 1e-6 && x <= f.x1 + 1e-6 && y >= f.y0 - 1e-6 && y <= f.y1 + 1e-6, `${px},${py},${z}`);
      }
    }
  }
});

test("the iso pose matches the policy's last row", () => {
  const pose = poseFor(cameraAt(200), SIZE, ZOOM_POLICY);
  assert.equal(pose.rotationX, -125);
  assert.equal(pose.rotationOrbit, 0);
});

test("a user turn and pitch apply in 3D and ease out as the map flattens", () => {
  const size = { width: 800, height: 800 };
  const camera = (span: number) => ({ x: 0, y: 0, zoom: Math.log2(800 / span), orbit: 90, pitch: 10 });
  const angle = (span: number) => {
    const { rotationX, rotationOrbit } = poseFor(camera(span), size);
    return [rotationX, rotationOrbit];
  };
  assert.deepEqual(angle(200), [-100, 90]);
  assert.deepEqual(angle(1000), [-90, 0]);
});
