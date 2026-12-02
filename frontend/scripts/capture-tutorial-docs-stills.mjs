#!/usr/bin/env node
/**
 * Capture get-started tutorial stills (Pyxa small 3D cluster map + Inspect cube).
 *
 * Prereq:
 *   uv run --group demo python scripts/export-volume-docs-tutorial-fixture.py
 *   npm run dev:fixture:volume-small-if-missing
 *   cd frontend && npm run dev:landmarks-volume-small &  # :5174
 *   node scripts/capture-tutorial-docs-stills.mjs
 *
 * Env: VOLUME_URL (default http://127.0.0.1:5174)
 *
 * The ileum step-4 GALT lasso still is captured manually (see issue #370).
 */
import { mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

import {
  VIEWPORT,
  applyDocsHarnessTheme,
  installDocsCaptureChrome,
  milumeSidecarSha,
  screenshotLandmarks,
  waitForLandmarks,
  writeSidecar,
} from "./lib/docs-tool-media.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const assets = join(root, "website", "content", "assets", "tutorials");
const volumeUrl = process.env.VOLUME_URL ?? "http://127.0.0.1:5174";
const volumeQuery = "?fixture=/landmarks-volume-fixture.small-tutorial.json&meshOpacity=0.6";
const sha = milumeSidecarSha(root);

async function setModel(page, patch) {
  await page.evaluate((p) => {
    const model = window.__landmarksModel;
    for (const [k, v] of Object.entries(p)) model.set(k, v);
    model.save_changes();
  }, patch);
}

async function screenshotInspectCube(page, path) {
  const dialog = page.getByRole("dialog", { name: "Cube" });
  await dialog.waitFor({ state: "visible", timeout: 120_000 });
  await dialog.screenshot({ path });
}

async function closeFloatingPanels(page) {
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(80);
  }
}

async function captureVolumePair(browser, relDir, name, setup, { shot = "landmarks", outDir } = {}) {
  outDir = outDir ?? join(assets, relDir);
  mkdirSync(outDir, { recursive: true });
  for (const theme of ["dark", "light"]) {
    const page = await browser.newPage({ viewport: VIEWPORT });
    await installDocsCaptureChrome(page, theme);
    await page.goto(`${volumeUrl}${volumeQuery}`, { waitUntil: "domcontentloaded", timeout: 300_000 });
    await waitForLandmarks(page);
    await applyDocsHarnessTheme(page, theme);
    await setup(page, theme);
    if (shot === "cube") {
      await screenshotInspectCube(page, join(outDir, `${name}.${theme}.png`));
    } else {
      await screenshotLandmarks(page, join(outDir, `${name}.${theme}.png`));
    }
    await page.close();
  }
  writeSidecar(join(outDir, `${name}.json`), {
    dataset: "hf:Stellaromics/demo:small",
    seed: 0,
    milume: sha,
  });
  console.log("still", join("tutorials", relDir, name));
}

async function openInspectCube(page) {
  const at = await page.evaluate(() => {
    const vs = window.__landmarksEngine.getViewState().target;
    return [vs[0], vs[1]];
  });
  await setModel(page, { inspect_cx: at[0], inspect_cy: at[1], inspect_open: true });
  const view = page.locator('[role="dialog"][aria-label="Cube"] .volume-cube__view');
  await view.waitFor({ state: "visible", timeout: 300_000 });
  await page.waitForFunction(
    () => document.querySelector(".volume-cube__view")?.getAttribute("data-refining") === "false",
    null,
    { timeout: 300_000 },
  );
  const bar = page.getByTestId("context-inspect-toolbar");
  const labels = bar.getByTestId("layer-toggle-labels");
  if ((await labels.getAttribute("aria-pressed")) !== "true") await labels.click();
  const image = bar.getByTestId("layer-toggle-image");
  if ((await image.getAttribute("aria-pressed")) !== "true") await image.click();
  await page.waitForFunction(
    () => {
      const el = document.querySelector(".volume-cube__view");
      return el?.getAttribute("data-labels") === "on" && el?.getAttribute("data-image") === "on";
    },
    null,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(600);
  await closeFloatingPanels(page);
}

async function prepareClusterMap(page) {
  await setModel(page, { active_category: "cluster", color_mode: "categorical" });
  await waitForLandmarks(page);
  await closeFloatingPanels(page);
  await page.evaluate(() => window.__landmarksEngine.resetZoom());
  await page.waitForTimeout(400);
}

const INSPECT_CALLOUTS = [
  '[data-testid="context-inspect-toolbar"] [aria-label="Camera"]',
  '[data-testid="context-inspect-toolbar"] [aria-label="Move"]',
  '[data-testid="context-inspect-toolbar"] [data-testid="layer-toggle-image"]',
  '[data-testid="context-inspect-toolbar"] [data-testid="layer-toggle-labels"]',
];

async function numberCallouts(page, selectors) {
  const missing = await page.evaluate((selectors) => {
    const root = document.querySelector(".landmarks");
    root.querySelectorAll(".docs-callout").forEach((n) => n.remove());
    const rr = root.getBoundingClientRect();
    const missing = [];
    selectors.forEach((sel, i) => {
      const el = root.querySelector(sel);
      if (!el) {
        missing.push(sel);
        return;
      }
      const b = el.getBoundingClientRect();
      const cx = b.left + b.width / 2 - rr.left;
      const stem = document.createElement("div");
      stem.className = "docs-callout";
      stem.style.cssText = `position:absolute;left:${cx - 1}px;top:${b.bottom - rr.top}px;width:2px;height:16px;background:#e8590c;z-index:99998;pointer-events:none;`;
      const dot = document.createElement("div");
      dot.className = "docs-callout";
      dot.textContent = String(i + 1);
      dot.style.cssText = `position:absolute;left:${cx - 11}px;top:${b.bottom - rr.top + 14}px;width:22px;height:22px;border-radius:50%;background:#e8590c;color:#fff;font:700 12px/22px ui-sans-serif,system-ui,sans-serif;text-align:center;z-index:99999;pointer-events:none;`;
      root.appendChild(stem);
      root.appendChild(dot);
    });
    return missing;
  }, selectors);
  if (missing.length) console.warn("missing callouts", missing);
}

async function main() {
  const only = new Set((process.env.ONLY || "").split(",").filter(Boolean));
  const want = (name) => !only.size || only.has(name);
  const browser = await chromium.launch({
    headless: true,
    args: ["--enable-webgl", "--ignore-gpu-blocklist"],
  });
  try {
    if (want("map")) {
      await captureVolumePair(browser, "spatialdata-3d", "still-map-clusters", async (page) => {
        await prepareClusterMap(page);
      });
    }

    if (want("cube")) {
      await captureVolumePair(browser, "spatialdata-3d", "still-inspect-cube", async (page) => {
        await prepareClusterMap(page);
        await openInspectCube(page);
      }, { shot: "cube" });
    }

    if (want("inspect")) {
      const inspectAssets = join(root, "website", "content", "assets", "tools", "inspect-3d");
      await captureVolumePair(browser, "", "still-pill", async (page) => {
        await prepareClusterMap(page);
        await openInspectCube(page);
      }, { outDir: inspectAssets });
      await captureVolumePair(browser, "", "still-toolbar", async (page) => {
        await prepareClusterMap(page);
        await openInspectCube(page);
        await numberCallouts(page, INSPECT_CALLOUTS);
      }, { outDir: inspectAssets });
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
