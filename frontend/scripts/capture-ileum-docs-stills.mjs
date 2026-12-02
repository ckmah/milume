#!/usr/bin/env node
/**
 * Capture Tools & modes **stills** on ileum (``demos/data:ileum``).
 *
 * Prereq:
 *   uv run --group demo python scripts/export-ileum-docs-base.py
 *   cd frontend && npm run dev:landmarks &
 *   node scripts/capture-ileum-docs-stills.mjs
 *
 * Env: LANDMARKS_URL (default http://127.0.0.1:5173)
 */
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

import {
  DATASET_ID,
  VIEWPORT,
  fitDenseTissueView,
  installDocsCaptureChrome,
  gotoDocsFixture,
  milumeSidecarSha,
  screenshotLandmarks,
  waitForLandmarks,
  writeSidecar,
} from "./lib/docs-tool-media.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const assets = join(root, "website", "content", "assets", "tools");
const baseUrl = process.env.LANDMARKS_URL ?? "http://127.0.0.1:5173";
const fixture = "/ileum-docs-base.json";
const sha = milumeSidecarSha(root);

async function canvasBox(page) {
  const canvas = page.locator("canvas.landmarks__webgl").first();
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas box missing");
  return box;
}

const STATE_KEYS = [
  "color_mode",
  "raster_basis",
  "raster_embedding_key",
  "legend_title",
  "legend_labels",
];

async function setModel(page, patch) {
  await page.evaluate(
    ({ patch, stateKeys }) => {
      const model = window.__landmarksModel;
      const statePatch = {};
      const top = {};
      for (const [k, v] of Object.entries(patch)) {
        if (stateKeys.includes(k)) statePatch[k] = v;
        else top[k] = v;
      }
      if (Object.keys(statePatch).length) {
        model.set("_color_state", { ...(model.get("_color_state") || {}), ...statePatch });
      }
      for (const [k, v] of Object.entries(top)) model.set(k, v);
      model.save_changes();
    },
    { patch, stateKeys: STATE_KEYS },
  );
}

/** Docs frames are the widget box. Pass width/height in CSS px; dpr 2 matches the 1920-wide stills. */
async function frameWidget(page, width, height) {
  await page.evaluate(
    ({ width, height }) => {
      const style = document.getElementById("docs-frame") || document.createElement("style");
      style.id = "docs-frame";
      style.textContent = `
        .harness-shell { padding: 0 !important; min-height: 0 !important; }
        .harness-cell-output, .harness-cell-output > .w-full {
          width: ${width}px !important; max-width: none !important;
          height: ${height}px !important; padding: 0 !important; margin: 0 !important;
        }
        .landmarks {
          width: ${width}px !important; height: ${height}px !important; max-width: none !important;
        }
      `;
      document.documentElement.appendChild(style);
      window.__landmarksEngine?.resize?.();
    },
    { width, height },
  );
  await page.waitForTimeout(250);
}

async function numberCallouts(page, selectors) {
  const missing = await page.evaluate((selectors) => {
    const root = document.querySelector(".landmarks");
    root.querySelectorAll(".docs-callout").forEach((n) => n.remove());
    const rr = root.getBoundingClientRect();
    const missing = [];
    selectors.forEach((sel, i) => {
      const el = document.querySelector(sel);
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

async function captureStillPair(browser, relDir, name, setup, opts = {}) {
  const outDir = join(opts.outRoot ?? assets, relDir);
  mkdirSync(outDir, { recursive: true });
  const width = opts.width ?? VIEWPORT.width;
  const height = opts.height ?? VIEWPORT.height;
  const dpr = opts.dpr ?? 1;
  const useFixture = opts.fixture ?? fixture;
  for (const theme of ["dark", "light"]) {
    const page = await browser.newPage({
      viewport: { width: Math.max(width, 960), height: height + 80 },
      deviceScaleFactor: dpr,
    });
    await installDocsCaptureChrome(page, theme);
    await gotoDocsFixture(page, baseUrl, useFixture);
    if (opts.frame) await frameWidget(page, width, height);
    if (opts.fit !== false) await fitDenseTissueView(page);
    await setup(page, theme);
    await screenshotLandmarks(page, join(outDir, `${name}.${theme}.png`));
    await page.close();
  }
  writeSidecar(join(outDir, `${name}.json`), {
    dataset: DATASET_ID,
    seed: 0,
    milume: sha,
  });
  console.log("still", join(relDir, name));
}

async function captureMeasureWidgetPane(browser) {
  const dir = join("/opt/cursor/artifacts");
  mkdirSync(dir, { recursive: true });
  for (const theme of ["dark", "light"]) {
    const out = join(dir, `measure-widget.${theme}.png`);
    const page = await browser.newPage({ viewport: VIEWPORT });
    await installDocsCaptureChrome(page, theme);
    await gotoDocsFixture(page, baseUrl, fixture);
    await fitDenseTissueView(page);
    const bounds = await page.evaluate(() => {
      const m = window.__landmarksModel;
      const xb = m.get("x_bounds");
      const yb = m.get("y_bounds");
      return { x0: xb[0], x1: xb[1], y0: yb[0], y1: yb[1] };
    });
    const cx = (bounds.x0 + bounds.x1) / 2;
    const cy = (bounds.y0 + bounds.y1) / 2;
    const span = Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0);
    await setModel(page, {
      landmarks: [
        {
          id: "villus-axis",
          type: "spline",
          vertices: [
            [cx - span * 0.18, cy - span * 0.08],
            [cx, cy + span * 0.06],
            [cx + span * 0.2, cy - span * 0.04],
          ],
          tension: 0.35,
          buffer_width: span * 0.07,
          buffer_side: "both",
          line_style: "solid",
          color: "#00e5ff",
        },
      ],
      selected_kind: "landmark",
      selected_index: 0,
    });
    await waitForLandmarks(page);
    await screenshotLandmarks(page, out);
    await page.close();
    console.log("measure widget pane", out);
  }
}

const HI = { frame: true, width: 960, height: 600, dpr: 2 };
const only = new Set((process.env.ONLY || "").split(",").filter(Boolean));
const want = (name) => !only.size || only.has(name);
const DOC = { frame: true, width: 960, height: 700, dpr: 1 };

async function splineAtView(page) {
  const landmark = await page.evaluate(() => {
    const vs = window.__landmarksEngine.getViewState().target;
    const span = 180;
    return {
      id: "villus-axis",
      type: "spline",
      vertices: [
        [vs[0] - span, vs[1] - span * 0.3],
        [vs[0], vs[1] + span * 0.2],
        [vs[0] + span, vs[1] - span * 0.15],
      ],
      tension: 0.35,
      buffer_width: span * 0.35,
      buffer_side: "both",
      line_style: "solid",
      color: "#00e5ff",
    };
  });
  await setModel(page, {
    landmarks: [landmark],
    selections: [
      {
        id: "crypt-patch",
        type: "polygon",
        vertices: landmark.vertices.map(([x, y]) => [x + 40, y + 30]),
      },
    ],
    selected_kind: "landmark",
    selected_index: 0,
  });
  await waitForLandmarks(page);
  return landmark;
}

async function captureReadme(browser) {
  const landmarks = JSON.parse(
    readFileSync(join(root, "frontend", "scripts", "hero-colon-landmarks.json"), "utf8"),
  );
  const width = 1576;
  const height = 820;
  for (const theme of ["dark", "light"]) {
    const page = await browser.newPage({
      viewport: { width, height: height + 40 },
      deviceScaleFactor: 2,
    });
    await installDocsCaptureChrome(page, theme);
    await gotoDocsFixture(page, baseUrl, "/colon-a2-n25000-fixture.json");
    await page.evaluate((width) => {
      const style = document.getElementById("docs-frame") || document.createElement("style");
      style.id = "docs-frame";
      style.textContent = `
        .harness-shell { padding: 0 !important; }
        .harness-cell-output { width: ${width}px !important; max-width: none !important; padding: 0 !important; margin: 0 auto !important; }
      `;
      document.documentElement.appendChild(style);
      window.__landmarksEngine?.resize?.();
    }, width);
    await page.waitForTimeout(300);
    await setModel(page, { landmarks, selections: [], selected_kind: "", selected_index: -1 });
    await page.evaluate(() => window.__landmarksEngine.resetZoom());
    await page.waitForTimeout(500);
    const out = join(root, "assets", `landmarks_widget_${theme}.png`);
    await screenshotLandmarks(page, out);
    copyFileSync(out, join(root, "website", "content", "assets", `landmarks_widget_${theme}.png`));
    await page.close();
    console.log("readme", out);
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ["--enable-webgl", "--ignore-gpu-blocklist"],
  });
  try {
    if (want("map")) await captureStillPair(browser, "index", "still-map", async (page) => {
      await numberCallouts(page, [
        '[aria-label="Select"]',
        '[aria-label="Lasso. Right-click for shape menu."]',
        '[aria-label="Spline. Right-click for landmark menu."]',
        '[role="tab"][aria-selected="true"]',
        '[aria-label="Inspect"]',
        '[aria-label="Probe"]',
      ]);
    }, HI);

    if (want("rulers")) await captureStillPair(browser, "navigate", "still-rulers", async (page) => {
      await setModel(page, { show_rulers: true });
      await page.waitForTimeout(300);
    }, HI);

    if (want("dropdown")) await captureStillPair(browser, "select-regions", "still-dropdown", async (page) => {
      await page.locator('[aria-label="Lasso. Right-click for shape menu."]').click({ button: "right" });
      await page.waitForTimeout(300);
    }, HI);

    if (want("toolbar")) await captureStillPair(browser, "landmarks", "still-toolbar", async (page) => {
      await splineAtView(page);
      await numberCallouts(page, [
        '[aria-label="Color"]',
        '[aria-label="Tension"]',
        '[aria-label="Buffer"]',
        '[aria-label="Make selection from buffer"]',
        '[aria-label="Convert type"]',
      ]);
    }, HI);

    if (want("menu")) await captureStillPair(browser, "landmarks", "still-menu", async (page) => {
      await splineAtView(page);
      const box = await canvasBox(page);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
      await page.waitForTimeout(300);
    }, HI);

    if (want("layers")) await captureStillPair(browser, "color-layers", "still-layers", async (page) => {
      await splineAtView(page);
      await setModel(page, { selected_kind: "", selected_index: -1 });
      await page.waitForTimeout(200);
      await page.evaluate(() => {
        const root = document.querySelector(".landmarks");
        const rr = root.getBoundingClientRect();
        const rows = [...document.querySelectorAll("[data-panel-row]")].filter((el) =>
          /crypt-patch|villus-axis/.test(el.textContent || ""),
        );
        rows.forEach((el, i) => {
          const b = el.getBoundingClientRect();
          const dot = document.createElement("div");
          dot.className = "docs-callout";
          dot.textContent = String(i + 1);
          dot.style.cssText = `position:absolute;left:${b.right - rr.left - 28}px;top:${b.top - rr.top + 4}px;width:22px;height:22px;border-radius:50%;background:#e8590c;color:#fff;font:700 12px/22px ui-sans-serif,system-ui,sans-serif;text-align:center;z-index:99999;pointer-events:none;`;
          root.appendChild(dot);
        });
      });
    }, HI);

    if (want("cells")) await captureStillPair(
      browser,
      "explore-cells-2d",
      "still-cell-types",
      async () => {},
      { ...DOC, outRoot: join(root, "website", "content", "assets", "tutorials") },
    );

    if (want("layer")) await captureStillPair(
      browser,
      "explore-cells-2d",
      "still-anatomical-layer",
      async () => {},
      {
        ...DOC,
        fixture: "/ileum-docs-layer.json",
        outRoot: join(root, "website", "content", "assets", "tutorials"),
      },
    );

    if (want("readme")) await captureReadme(browser);

    if (want("probe")) await captureStillPair(browser, "probe", "still-pinned", async (page) => {
      await setModel(page, {
        render_mode: "raster",
        active_genes: ["Apob", "Slc5a1", "Nos2"],
        color: ["Apob", "Slc5a1", "Nos2"],
        color_mode: "continuous",
        raster_basis: "genes",
        legend_title: "Apob, Slc5a1, Nos2",
      });
      await page.getByRole("radio", { name: "Probe", exact: true }).click();
      await waitForLandmarks(page);
      const box = await canvasBox(page);
      await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.46);
      await page.mouse.click(box.x + box.width * 0.52, box.y + box.height * 0.46);
      await page.waitForTimeout(500);
    });

    if (want("genes")) await captureStillPair(browser, "color-layers", "still-genes", async (page) => {
      await page.getByRole("tab", { name: "genes" }).click();
      await setModel(page, {
        active_genes: ["Apob", "Slc5a1", "Nos2"],
        color: ["Apob", "Slc5a1", "Nos2"],
        color_mode: "continuous",
        raster_basis: "genes",
        legend_title: "Apob, Slc5a1, Nos2",
      });
      await waitForLandmarks(page);
    });

    if (want("embed")) await captureStillPair(browser, "color-layers", "still-embed", async (page) => {
      await page.getByRole("tab", { name: "embed" }).click();
      await setModel(page, {
        color: "X_umap",
        color_mode: "embedding",
        raster_basis: "embedding",
        raster_embedding_key: "X_umap",
        legend_title: "X_umap",
      });
      await waitForLandmarks(page);
    });

    if (want("measure")) await captureMeasureWidgetPane(browser);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
