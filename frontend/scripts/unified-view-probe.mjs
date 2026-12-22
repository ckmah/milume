// Probe for the unified map/volume view on the landmarks-volume harness.
// Usage: node scripts/unified-view-probe.mjs <baseURL> <outDir> [step...]
// Steps: parity (orbit top-down vs orthographic pixels), tiles (bricks, pitch and frame cost by span),
// motion (displayed-frame intervals through an animated tilt), seam (a brick boundary close up).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "@playwright/test";

const [baseURL = "http://127.0.0.1:5199", outDir = "/tmp/arena-unified-view/shots", ...steps] = process.argv.slice(2);
const run = new Set(steps.length ? steps : ["parity", "tiles"]);
mkdirSync(outDir, { recursive: true });

const gpu = process.platform === "darwin" && process.env.E2E_GPU !== "0";
const browser = await chromium.launch({
  headless: true,
  args: gpu ? ["--use-angle=metal", "--use-gl=angle", "--ignore-gpu-blocklist", "--enable-gpu"] : [],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
page.on("pageerror", (e) => console.error("pageerror:", e.message, (e.stack || "").split("\n").slice(0, 8).join(" | ")));
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") console.error(`console.${m.type()}:`, m.text());
});

async function boot(query) {
  const warm = await page.evaluate(() => typeof window.__harnessReset === "function").catch(() => false);
  if (warm) await page.evaluate((q) => window.__harnessReset(q), query);
  else await page.goto(`${baseURL}/?${query}`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Number.isFinite(window.__landmarksEngine?.getViewState?.()?.zoom));
  // The backdrop rasterizes after the view settles (280 ms) and arrives over the comm.
  await page.waitForFunction(() => window.__landmarksEngine.getLayerIds().includes("map-image-backdrop"), null, {
    timeout: 30_000,
  });
  await page.waitForTimeout(600);
}

async function shot(name) {
  const box = await page.locator("canvas.landmarks__webgl").first().boundingBox();
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file, clip: box });
  return file;
}

/** The canvas's pixels right after a synchronous redraw (same task, so the back buffer is intact). */
async function readCanvas(key) {
  return page.evaluate((k) => {
    const canvas = document.querySelector("canvas.landmarks__webgl");
    const gl = canvas.getContext("webgl2");
    window.__landmarksEngine.frameStats({ frames: 1 });
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    window[k] = { w, h, px };
    return [w, h];
  }, key);
}

async function compare(a, b) {
  return page.evaluate(
    ([ka, kb]) => {
      const A = window[ka];
      const B = window[kb];
      if (A.w !== B.w || A.h !== B.h) return { sizeMismatch: [A.w, A.h, B.w, B.h] };
      let differing = 0;
      let maxDiff = 0;
      for (let i = 0; i < A.px.length; i += 4) {
        let d = 0;
        for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(A.px[i + c] - B.px[i + c]));
        if (d > 0) differing++;
        if (d > maxDiff) maxDiff = d;
      }
      return { pixels: A.px.length / 4, differing, ratio: differing / (A.px.length / 4), maxDiff };
    },
    [a, b],
  );
}

const report = {};

if (run.has("baseline")) {
  await boot("view=ortho");
  await boot("view=ortho");
  const dpr = await page.evaluate(() => {
    const c = document.querySelector("canvas.landmarks__webgl");
    return { dpr: window.devicePixelRatio, client: [c.clientWidth, c.clientHeight], buffer: [c.width, c.height] };
  });
  console.log("baseline: two orthographic mounts done", JSON.stringify(dpr));
}

if (run.has("parity")) {
  await boot("view=ortho");
  report.parityViewOrtho = await page.evaluate(() => window.__landmarksEngine.getViewState());
  await readCanvas("__pxOrtho");
  await shot("u0-parity-ortho");
  await boot("");
  report.parityViewOrbit = await page.evaluate(() => window.__landmarksEngine.getViewState());
  await readCanvas("__pxOrbit");
  await shot("u0-parity-orbit-pitch0");
  report.parity = await compare("__pxOrtho", "__pxOrbit");
  console.log("parity", JSON.stringify(report.parity));
}

/** The camera at `span` µm across the shorter side, centred on (x, y); resolves when the bricks settle. */
async function viewAt(span, x, y, { animate = false } = {}) {
  await page.evaluate(
    ([s, cx, cy, a]) => {
      const eng = window.__landmarksEngine;
      const c = document.querySelector("canvas.landmarks__webgl");
      const zoom = Math.log2(Math.min(c.clientWidth, c.clientHeight) / s);
      eng.setViewState({ target: [cx, cy, 0], zoom }, a ? { animate: true, duration: 400 } : undefined);
    },
    [span, x, y, animate],
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  if (animate) await page.waitForTimeout(500);
  await page.waitForFunction(
    () => {
      const h = document.querySelector(".landmarks__plot-host");
      const s = window.__landmarksEngine.getBrickStats();
      return h && s && s.loading === 0 && s.ready === s.wanted && h.dataset.bricksWanted === String(s.wanted);
    },
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(400);
  return page.evaluate(() => ({
    pitch: Number(document.querySelector(".landmarks__plot-host").dataset.cameraPitch),
    bricks: window.__landmarksEngine.getBrickStats(),
    frame: window.__landmarksEngine.frameStats({ frames: 120 }),
  }));
}

if (run.has("tiles")) {
  const tag = process.env.SHOT_TAG ?? "u3";
  await boot("");
  report.tiles = {};
  for (const span of [900, 700, 620, 550, 450, 350, 300, 150]) {
    const r = await viewAt(span, 420, 430);
    r.file = await shot(`${tag}-span-${span}`);
    report.tiles[span] = r;
    console.log(span, JSON.stringify(r));
  }
  const out = await viewAt(1400, 375, 375);
  report.tiles.zoomedOut = out;
  console.log("zoomed out", JSON.stringify(out));
}

if (run.has("motion")) {
  // A 1.5 s animated zoom from the flat map to iso with every brick resident: the interval
  // between displayed frames, which vsync bounds from below.
  await boot("");
  await viewAt(250, 420, 430);
  await viewAt(900, 420, 430);
  report.motion = await page.evaluate(async () => {
    const eng = window.__landmarksEngine;
    const c = document.querySelector("canvas.landmarks__webgl");
    const zoom = Math.log2(Math.min(c.clientWidth, c.clientHeight) / 250);
    const gaps = [];
    let last = performance.now();
    const t0 = last;
    eng.setViewState({ target: [420, 430, 0], zoom }, { animate: true, duration: 1500 });
    await new Promise((done) => {
      const tick = (t) => {
        gaps.push(t - last);
        last = t;
        if (t - t0 < 1600) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    gaps.sort((a, b) => a - b);
    const at = (q) => gaps[Math.min(gaps.length - 1, Math.floor(q * gaps.length))];
    return { frames: gaps.length, p50: at(0.5), p95: at(0.95), max: gaps[gaps.length - 1] };
  });
  console.log("motion", JSON.stringify(report.motion));
}

if (run.has("seam")) {
  // Brick boundaries (x = 512 µm on the fixture's s0 grid of 128 µm chunks), close up, flat and at iso.
  await boot("");
  for (const span of [520, 200, 50]) {
    await viewAt(span, 512, 440);
    await shot(`seam-span-${span}`);
  }
}

writeFileSync(path.join(outDir, "probe-report.json"), JSON.stringify(report, null, 2));
await browser.close();
