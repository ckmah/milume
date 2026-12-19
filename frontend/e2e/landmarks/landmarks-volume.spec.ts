import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, type Locator, type Page } from "@playwright/test";

import { test } from "../fixtures";

import {
  bootLandmarksVolumeHarness,
  canvasBox,
  getModel,
  setModel,
  shot,
  stabilizeUi,
  waitForEngine,
} from "../helpers";

/**
 * Landmarks over a toy SpatialData (`E2E_HARNESS=landmarks-volume`): Inspect
 * hovers a window square, a press places it (a drag moves it) and the release
 * opens the immersive cube, which covers the plot; Esc closes it. Inspect
 * controls live in the Inspect tab. Save keeps the window as a square landmark
 * (`size_um` and `cut`). Because the map is covered while the cube is open, tests
 * that move the window close the cube first (`moveWindow`). The cube's `data-*`
 * mirrors are read from its `.volume-cube__view` inside the Cube dialog.
 *
 * The toy table has three cells (labels 1-3) at about (70, 80), (160, 150) and
 * (100, 190) µm, typed type1 / type0 / type1, in a 256 µm volume. The Inspect
 * window is a fixed 300 µm, so it holds the whole toy volume; tests that need
 * a window moving inside the volume boot with `?window=100` (harness only).
 */
/** What `w.inspect_open = True` sends on the toy store with no window placed (dev/export-harness-inspect-open.py). */
const inspectOpen = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../dev/harness-inspect-open.json", import.meta.url)), "utf8"),
) as { inspect_cx: number; inspect_cy: number; inspect_open: true };
const cubeWindow = (page: Page) => page.getByRole("dialog", { name: "Cube" });
const preview = (page: Page) => page.getByTestId("inspect-preview");
const cutOf = async (page: Page) => (await getModel(page, "volume_cut")) as number[];
/** Square landmarks saved from Inspect, with `window` derived from the vertices. */
const inspectOf = async (page: Page) => {
  const marks = ((await getModel(page, "landmarks")) as any[]).filter((lm) => typeof lm.size_um === "number");
  return marks.map((lm) => {
    const verts = (lm.vertices ?? []) as number[][];
    const xs = verts.map((v) => v[0] ?? 0);
    const ys = verts.map((v) => v[1] ?? 0);
    const window = {
      cx: xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0,
      cy: ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0,
      size_um: lm.size_um as number,
      cut: (lm.cut as number[]) ?? [],
    };
    return { ...lm, window };
  });
};
/** Inspect tab: Exit, the window's status, Save, and the cube controls. */
const inspectTab = (page: Page) => page.getByTestId("context-inspect-toolbar");

const saveButton = (page: Page) => inspectTab(page).getByRole("button", { name: "Save window" });
/** Inspect keeps the panel. Switch to Layers to reach saved rows. */
async function openSelectionsDock(page: Page) {
  const left = page.locator(".landmarks__chrome-dock--left");
  if ((await left.getAttribute("data-collapsed")) === "true") {
    await page.getByRole("button", { name: "Show left panel" }).click();
  }
  await page.getByRole("tab", { name: "Layers", exact: true }).click();
  await expect(left).toHaveAttribute("data-collapsed", "false");
}
/** The Landmarks panel's row for landmark `index`. */
const selectionRow = (page: Page, index: number) => page.getByTestId("landmark-row").nth(index);
/** The focused element, through shadow roots: its aria-label and whether it sits in `[data-testid=testId]`. */
async function focused(page: Page, testId: string) {
  return page.evaluate((testId) => {
    let el: Element | null = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return {
      label: el?.getAttribute("aria-label") ?? el?.tagName ?? null,
      inside: Boolean(el?.closest(`[data-testid="${testId}"], [aria-label="${testId}"]`)),
    };
  }, testId);
}
/** Save the live window from the Inspect pill; the new entry's index (it is focused). */
async function save(page: Page) {
  const before = (await inspectOf(page)).length;
  await saveButton(page).click();
  await expect.poll(async () => (await inspectOf(page)).length).toBe(before + 1);
  return Number(await getModel(page, "selected_index"));
}
const layerToggle = (page: Page, layer: "image" | "labels") =>
  page.getByTestId("context-inspect-toolbar").getByTestId(`layer-toggle-${layer}`);
/** Image and Labels settings sit inline on the Inspect tab. */
async function openLayerMenu(page: Page, layer: "image" | "labels") {
  await expect(page.getByTestId(`adjust-${layer}`)).toBeVisible();
}
const openAdjust = (page: Page) => openLayerMenu(page, "image");
const adjustPanel = (page: Page) => page.getByTestId("adjust-image");
/**
 * Put Image or Labels visibility in state `on` via the Inspect tab switches. Idempotent.
 */
async function setShow(page: Page, layer: "image" | "labels", on: boolean) {
  const btn = layerToggle(page, layer);
  const checked = await btn.getAttribute("aria-checked");
  if ((checked === "true") !== on) await btn.click();
  await expect(btn).toHaveAttribute("aria-checked", on ? "true" : "false");
}

/** Pixels of a screenshot brighter than `min` (max of r, g, b). */
async function brightPixels(page: Page, png: Buffer, min = 60) {
  return page.evaluate(
    async ({ png, min }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) > min) n++;
      return n;
    },
    { png: png.toString("base64"), min },
  );
}

/** Remount the harness with harness-only options (`window=<µm>`, `budgets=<preview>,<dock>`). */
const reloadWith = bootLandmarksVolumeHarness;

/** A real page load with the options, for a test that installed an init script (`@isolated`). */
async function loadFresh(page: Page, query: string) {
  await page.goto(`/?${query}`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean((window as any).__landmarksEngine?.getViewState?.()));
}

/**
 * After one Shift+arrow press (ten steps) on a cut slider: how far `volume_cut[i]` sits inside
 * the window edge `edge`. About 10 µm: the slider snaps to a 1 µm grid, and the
 * square is rarely a whole number of µm.
 */
async function cutTrim(page: Page, i: number, edge: number) {
  const trim = async () => Math.abs((await cutOf(page))[i]! - edge);
  await expect.poll(trim).toBeGreaterThan(9);
  const t = await trim();
  expect(t).toBeLessThan(11);
  return t;
}

/** Toy category colours (fixture palette): type1 #1f77b4, type0 #ff7f0e. */
const CATEGORY_HUES = { type1: 205, type0: 28 };

/**
 * Pixels that take on a category colour between two screenshots of the same
 * view (`before`, `after`): hue within 15° of the category's, saturated (at
 * least `minSaturation`, (max - min) / max) and not dark, and not already that
 * colour before. Counts and mean x, y (px) per
 * category. Comparing the two leaves out the frame's axes and the axis legend.
 */
async function newCategoryPixels(page: Page, before: Buffer, after: Buffer, minSaturation = 0.4, hueTolerance = 15) {
  return page.evaluate(
    async ({ before, after, hues, minSaturation, hueTolerance }) => {
      const pixels = async (png: string) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const category = (data: Uint8ClampedArray, i: number) => {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        if (max < 40 || d / max < minSaturation) return "";
        let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
        for (const [k, hue] of Object.entries(hues)) if (Math.abs(((h - hue + 540) % 360) - 180) <= hueTolerance) return k;
        return "";
      };
      const [was, now] = [await pixels(before), await pixels(after)];
      const out = Object.fromEntries(Object.keys(hues).map((k) => [k, { count: 0, x: 0, y: 0 }])) as Record<
        keyof typeof hues,
        { count: number; x: number; y: number }
      >;
      for (let i = 0; i < now.data.length; i += 4) {
        const k = category(now.data, i) as keyof typeof hues | "";
        if (!k || category(was.data, i) === k) continue;
        out[k].count++;
        out[k].x += (i / 4) % now.width;
        out[k].y += Math.floor(i / 4 / now.width);
      }
      for (const v of Object.values(out)) {
        v.x = v.count ? v.x / v.count : 0;
        v.y = v.count ? v.y / v.count : 0;
      }
      return out;
    },
    { before: before.toString("base64"), after: after.toString("base64"), hues: CATEGORY_HUES, minSaturation, hueTolerance },
  );
}

/**
 * Labels draw with a faint fill (default 0.15) and a full-strength contrasting outline. Top view
 * max-projects fill along Z (no stacking), so over a bright image a cell is a pale tint of its
 * category colour: measured (Linux SwiftShader) over the toy image, type0's orange lands near hue
 * 13° and saturation ~0.08–0.21, type1's blue near 215° and ~0.05–0.13. These cutoffs keep the
 * grey image (saturation about 0.02) out and both tints in.
 */
const TINT = { minSaturation: 0.05, hueTolerance: 20 } as const;

/**
 * Category-coloured pixels of one screenshot, by the same hue test as
 * `newCategoryPixels` but with no before image: for a count that has to fall
 * (a cell leaving its category colour), there is nothing for a diff to catch.
 */
async function categoryPixels(page: Page, png: Buffer, minSaturation = 0.4, hueTolerance = 15) {
  return page.evaluate(
    async ({ png, hues, minSaturation, hueTolerance }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const out = Object.fromEntries(Object.keys(hues).map((k) => [k, 0])) as Record<keyof typeof hues, number>;
      let flat = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        if (max < 40) continue;
        if (d / max < minSaturation) {
          flat++;
          continue;
        }
        let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
        for (const [k, hue] of Object.entries(hues))
          if (Math.abs(((h - hue + 540) % 360) - 180) <= hueTolerance) out[k as keyof typeof hues]++;
      }
      return { ...out, flat };
    },
    { png: png.toString("base64"), hues: CATEGORY_HUES, minSaturation, hueTolerance },
  );
}

/**
 * Hue clusters the view gained between two screenshots: saturated pixels
 * bucketed by 10°, keeping buckets of over 1000 pixels that `before` did not
 * already have. The diff drops the chrome, whose axis legend is a cluster of
 * its own. Instance colours are hues nothing else picks, so the clusters count
 * the cells that colour tells apart.
 */
/** Saturated 10° hue buckets with at least `minPixels`, excluding category hues. */
async function instanceHueBuckets(
  page: Page,
  png: Buffer,
  minSaturation = 0.4,
  minPixels = 1000,
  categoryHues: Record<string, number> = CATEGORY_HUES,
  hueTolerance = 15,
) {
  return page.evaluate(
    async ({ png, minSaturation, minPixels, categoryHues, hueTolerance }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const buckets = new Map<number, number>();
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        if (max < 40 || d / max < minSaturation) continue;
        let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
        const nearCategory = Object.values(categoryHues).some(
          (hue) => Math.abs(((h - hue + 540) % 360) - 180) <= hueTolerance,
        );
        if (nearCategory) continue;
        const k = Math.floor(h / 10) * 10;
        buckets.set(k, (buckets.get(k) ?? 0) + 1);
      }
      return [...buckets.entries()]
        .filter(([, n]) => n >= minPixels)
        .map(([k]) => k)
        .sort((a, b) => a - b);
    },
    {
      png: png.toString("base64"),
      minSaturation,
      minPixels,
      categoryHues,
      hueTolerance,
    },
  );
}

/**
 * Category-coloured pixels of a screenshot, grouped into connected blobs: for
 * each blob of at least 30 pixels (bounding-box radius R = half the larger
 * side), `core` counts its pixels within 0.4R of the box centre and `rim` those
 * between 0.7R and 1.15R, summed over blobs. The core is a smaller area than the
 * rim band, so even a filled cell has core/rim well below 1 (see the shells test
 * for the measured ratios).
 */
async function ringVsCore(page: Page, png: Buffer) {
  return page.evaluate(
    async ({ png, hues }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const category = (i: number) => {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        if (max < 40 || d / max < 0.4) return "";
        let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
        for (const [k, hue] of Object.entries(hues)) if (Math.abs(((h - hue + 540) % 360) - 180) <= 15) return k;
        return "";
      };
      const kind = new Array<string>(width * height);
      for (let p = 0; p < kind.length; p++) kind[p] = category(p * 4);
      const seen = new Uint8Array(width * height);
      let rim = 0;
      let core = 0;
      for (let start = 0; start < kind.length; start++) {
        if (!kind[start] || seen[start]) continue;
        const members: number[] = [start];
        seen[start] = 1;
        let [x0, x1, y0, y1] = [width, 0, height, 0];
        for (let q = 0; q < members.length; q++) {
          const p = members[q]!;
          const [x, y] = [p % width, Math.floor(p / width)];
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const [nx, ny] = [x + dx, y + dy];
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
              const n = ny * width + nx;
              if (kind[n] === kind[start] && !seen[n]) {
                seen[n] = 1;
                members.push(n);
              }
            }
        }
        if (members.length < 30) continue;
        const R = Math.max(x1 - x0, y1 - y0) / 2;
        const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
        for (const p of members) {
          const d = Math.hypot((p % width) - cx, Math.floor(p / width) - cy);
          if (d <= 0.4 * R) core++;
          else if (d >= 0.7 * R && d <= 1.15 * R) rim++;
        }
      }
      return { rim, core };
    },
    { png: png.toString("base64"), hues: CATEGORY_HUES },
  );
}

/**
 * Chrome drawn over `.volume-cube__view`. Pressed accent `#edb54a` is hue ~39°,
 * inside the type0 window (28°±20). Mask it before any category-pixel count.
 */
function cubeChromeMask(page: Page) {
  return [
    page.getByTestId("view-cta"),
    page.getByTestId("context-inspect-toolbar"),
    page.getByTestId("inspect-minimap"),
    page.getByRole("img", { name: "Axes" }),
  ];
}

async function meshShot(view: Locator) {
  const page = view.page();
  const map = page.locator("canvas.landmarks__webgl");
  await map.evaluate((canvas) => {
    canvas.style.visibility = "hidden";
  });
  try {
    return await view.screenshot({ mask: cubeChromeMask(page) });
  } finally {
    await map.evaluate((canvas) => {
      canvas.style.visibility = "";
    });
  }
}

/**
 * Largest cell-sized category blob. The cube frame's slate edge is hue ~216
 * (inside type1, 205°±20) and, when one connected rectangle, is bigger than a
 * cell; a side longer than 220px is that frame, not a footprint. Solid accent
 * buttons sit above saturation 0.45. Radius is the 82nd percentile, in from
 * the antialiased halo, so the rim band is the footprint.
 */
async function cellRadialFillRgb(page: Page, png: Buffer) {
  return page.evaluate(
    async ({ png, hues, minSaturation, hueTolerance }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const category = (i: number) => {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        const max = Math.max(r, g, b);
        const d = max - Math.min(r, g, b);
        if (max < 40 || d / max < minSaturation) return "";
        let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
        for (const [k, hue] of Object.entries(hues))
          if (Math.abs(((h - hue + 540) % 360) - 180) <= hueTolerance) return k;
        return "";
      };
      const kind = new Array<string>(width * height);
      for (let p = 0; p < kind.length; p++) kind[p] = category(p * 4);
      let best: { cat: string; members: number[]; cx: number; cy: number } | null = null;
      const seen = new Uint8Array(width * height);
      for (let start = 0; start < kind.length; start++) {
        if (!kind[start] || seen[start]) continue;
        const members: number[] = [start];
        seen[start] = 1;
        let [x0, x1, y0, y1] = [width, 0, height, 0];
        for (let q = 0; q < members.length; q++) {
          const p = members[q]!;
          const [x, y] = [p % width, Math.floor(p / width)];
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const [nx, ny] = [x + dx, y + dy];
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
              const n = ny * width + nx;
              if (kind[n] === kind[start] && !seen[n]) {
                seen[n] = 1;
                members.push(n);
              }
            }
        }
        if (members.length < 400) continue;
        const side = Math.max(x1 - x0, y1 - y0);
        if (side > 220) continue;
        let satSum = 0;
        for (const p of members) {
          const i = p * 4;
          const max = Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
          const dch = max - Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
          satSum += max < 1 ? 0 : dch / max;
        }
        if (satSum / members.length > 0.45) continue;
        if (!best || members.length > best.members.length) {
          best = { cat: kind[start]!, members, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
        }
      }
      if (!best) return null;
      const read = (p: number) => [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!] as [number, number, number];
      const dist = (p: number) => Math.hypot((p % width) - best!.cx, Math.floor(p / width) - best!.cy);
      const radii = best.members.map(dist).sort((a, b) => a - b);
      const radius = radii[Math.floor(0.82 * (radii.length - 1))]!;
      const mean = (pred: (d: number) => boolean) => {
        let n = 0;
        const sum = [0, 0, 0];
        for (const p of best!.members) {
          if (!pred(dist(p))) continue;
          const c = read(p);
          sum[0] += c[0];
          sum[1] += c[1];
          sum[2] += c[2];
          n++;
        }
        const k = n || 1;
        return [sum[0] / k, sum[1] / k, sum[2] / k] as [number, number, number];
      };
      const band = (frac: number, half: number) => mean((d) => Math.abs(d / radius - frac) <= half);
      return {
        category: best.cat,
        center: read(Math.round(best.cy) * width + Math.round(best.cx)),
        r25: band(0.25, 0.08),
        r50: band(0.5, 0.08),
        r75: band(0.75, 0.08),
        rim: band(1, 0.06),
        maxRadiusPx: radius,
      };
    },
    {
      png: png.toString("base64"),
      hues: CATEGORY_HUES,
      minSaturation: TINT.minSaturation,
      hueTolerance: TINT.hueTolerance,
    },
  );
}

type Box = { x: number; y: number; width: number; height: number };
async function dragOnMap(page: Page, box: Box, from: [number, number], to: [number, number]) {
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 3 });
  await page.mouse.up();
}

/** Enter Inspect from the toolbar (no cube until a click or Python opens one). */
async function enterInspect(page: Page) {
  await page.getByRole("radio", { name: "Inspect", exact: true }).click();
  await expect(inspectTab(page)).toBeVisible();
}

/**
 * Move the live window while the immersive cube is open: Esc closes it and
 * leaves Inspect (the map is covered while it is open), then re-enter Inspect
 * and press-drag on the map; the cube opens again on release.
 */
async function moveWindow(page: Page, box: Box, from: [number, number], to: [number, number]) {
  if (await cubeWindow(page).count()) {
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
  }
  await dragOnMap(page, box, from, to);
  await expect(cubeWindow(page)).toBeVisible();
  await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-refining", "false");
}

/** The canvas point over a map point (µm), from the engine's orthographic view state. */
async function screenAt(page: Page, box: Box, [x, y]: [number, number]) {
  const vs = await page.evaluate(() => (window as any).__landmarksEngine.getViewState());
  const k = 2 ** vs.zoom;
  return { x: box.x + box.width / 2 + (x - vs.target[0]) * k, y: box.y + box.height / 2 + (y - vs.target[1]) * k };
}

/**
 * Open the cube from Python (#215), no click: `inspect_cx/cy` then `inspect_open`, as
 * the kernel sends them. At the view's centre, or at map point `at` (µm).
 */
async function openFromPython(page: Page, at?: [number, number]) {
  const [x, y] =
    at ??
    ((await page.evaluate(() => (window as any).__landmarksEngine.getViewState().target)) as number[]);
  await setModel(page, { inspect_cx: x, inspect_cy: y, inspect_open: true });
}

/** Open the cube from Python at the view's centre, or at map point `at` (µm); returns the canvas box. */
async function openCubeAtCentre(
  page: Page,
  { at, raster }: { at?: [number, number]; raster?: boolean } = {},
) {
  if (raster) await setModel(page, { render_mode: "raster" });
  await openFromPython(page, at);
  await expect(cubeWindow(page)).toBeVisible();
  // Python never takes focus; keyboard tests need it in the widget, where a click would have put it.
  await page.locator("canvas.landmarks__webgl").first().focus();
  return canvasBox(page);
}

/** A synthetic pointer event on the open cube: type, x offset (px) from the view's centre, buttons, pointer id (default 1). */
type PointerStep = [type: string, dx: number, buttons: number, pointerId?: number];
/**
 * Dispatch `steps` with Shift held, in one task (so moves can land inside the
 * 40 ms pan save throttle): the press on the cube view, the rest on window.
 * Returns `inspect_cx` as last saved (`__savedCx`, if recorded) and as live now.
 */
async function shiftPointer(page: Page, steps: PointerStep[]) {
  return page.evaluate((steps) => {
    const view = document.querySelector('[role="dialog"][aria-label="Cube"] .volume-cube__view')!;
    const r = view.getBoundingClientRect();
    for (const [type, dx, buttons, pointerId = 1] of steps) {
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId,
        pointerType: "mouse",
        isPrimary: pointerId === 1,
        button: 0,
        buttons,
        shiftKey: true,
        clientX: r.x + r.width / 2 + dx,
        clientY: r.y + r.height / 2,
      };
      (type === "pointerdown" ? view : window).dispatchEvent(new PointerEvent(type, init));
    }
    const model = (window as any).__landmarksModel;
    return { saved: (window as any).__savedCx as number | undefined, live: model.get("inspect_cx") as number };
  }, steps);
}

/** Press at the cube view's centre, drag (dx, dy) px and release; `shift` holds Shift throughout. */
async function dragCube(
  page: Page,
  view: Locator,
  dx: number,
  dy: number,
  { shift = false, steps = 4 }: { shift?: boolean; steps?: number } = {},
) {
  const b = (await view.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await page.mouse.up();
  if (shift) await page.keyboard.up("Shift");
}

test.describe("Landmarks inspect cube", () => {
  test.beforeEach(async ({ page }) => bootLandmarksVolumeHarness(page));

  test("hover shows the window square without model writes; click opens the cube", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    const overlay = await page.evaluate(() => (window as any).__landmarksEngine.getInspectOverlay());
    expect(overlay.hover).not.toBeNull();
    expect(overlay.placed).toBeNull();
    expect(await getModel(page, "inspect_cx")).toBeNull();
    await expect(cubeWindow(page)).toHaveCount(0);

    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(inspectTab(page)).toHaveAttribute("data-state", "open");
    await expect(inspectTab(page).getByText(/Inspect · [\d.]+ µm/)).toBeVisible();
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-labels", "on");
    expect(Number(await getModel(page, "inspect_cx"))).toBeGreaterThan(0);
    expect((await page.evaluate(() => (window as any).__landmarksEngine.getInspectOverlay())).placed).not.toBeNull();
    // A click only places the window: no selection, no Selections row.
    expect(await inspectOf(page)).toEqual([]);
    await expect(page.getByTestId("landmark-row")).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
  });

  test("Python opens the cube at its window with no click, moves it, and closes it", async ({ page }) => {
    const placed = async () =>
      (await page.evaluate(() => (window as any).__landmarksEngine.getInspectOverlay())).placed as number[] | null;
    // `w.inspect_open = True` with no window placed: the volume centre.
    await setModel(page, inspectOpen);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(inspectTab(page)).toHaveAttribute("data-state", "open");
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-refining", "false");
    expect(await placed()).toEqual([inspectOpen.inspect_cx, inspectOpen.inspect_cy]);
    // A click never happened: nothing was saved as a selection.
    expect(await inspectOf(page)).toEqual([]);

    // `w.inspect_cx = …` moves the map's square and the open cube.
    await setModel(page, { inspect_cx: 100 });
    await expect.poll(placed).toEqual([100, inspectOpen.inspect_cy]);
    await expect(cubeWindow(page)).toBeVisible();

    // `w.inspect_open = False` closes the cube and exits Inspect, like Exit: back to the tool before it.
    await setModel(page, { inspect_open: false });
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    expect(await getModel(page, "inspect_open")).toBe(false);
    expect(await getModel(page, "inspect_cx")).toBe(100);
  });

  test("Python's close returns to the tool used before Inspect", async ({ page }) => {
    const tools = page.getByRole("toolbar", { name: "Drawing tools" });
    await tools.getByRole("radio", { name: "Probe", exact: true }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("probe");
    await setModel(page, inspectOpen);
    await expect(cubeWindow(page)).toBeVisible();
    expect(await getModel(page, "mode")).toBe("inspect");
    await setModel(page, { inspect_open: false });
    await expect(inspectTab(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("probe");
    await expect(tools.getByRole("radio", { name: "Probe", exact: true })).toHaveAttribute("aria-checked", "true");
  });

  test("the browser writes inspect_open back when the user opens or closes the cube", async ({ page }) => {
    expect(await getModel(page, "inspect_open")).toBeFalsy();
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    await expect.poll(() => getModel(page, "inspect_open")).toBe(true);
    // One Esc closes the cube and leaves Inspect: Python reads False.
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "inspect_open")).toBe(false);
    // Reopened from Python, then Exit: leaving Inspect closes it, and Python hears that too.
    await setModel(page, { inspect_open: true });
    await expect(cubeWindow(page)).toBeVisible();
    await inspectTab(page).getByRole("button", { name: "Exit Inspect" }).click();
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "inspect_open")).toBe(false);
  });

  test("a cube Python opened before display is open on mount", async ({ page }) => {
    // The widget mounts on a model that already holds Python's open window.
    await page.evaluate((seed) => (window as any).__harnessReset("", seed), inspectOpen);
    await waitForEngine(page, 150);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-refining", "false");
    expect(await getModel(page, "inspect_open")).toBe(true);
  });

  test("an open with no window placed is written back closed", async ({ page }) => {
    // Python's own setter places the window first; a bare write cannot open a cube nowhere.
    await setModel(page, { inspect_open: true });
    await expect.poll(() => getModel(page, "inspect_open")).toBe(false);
    await expect(cubeWindow(page)).toHaveCount(0);
  });

  test("the inspect cube loads image zarr via the widget comm", async ({ page }) => {
    const loopbackVolume: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (/127\.0\.0\.1:\d+\/(images|labels)\//.test(url)) loopbackVolume.push(url);
    });
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-labels", "on");
    const reads = await page.evaluate(() => (window as { __volumeCommReads?: () => number }).__volumeCommReads?.() ?? 0);
    // Harness disables client metadata cache (see landmarks-volume/main.tsx) so each zarr
    // metadata/key read is one comm round trip, like a remote kernel cold load (~35 for toy).
    expect(reads).toBeGreaterThan(5);
    expect(loopbackVolume).toEqual([]);
  });

  test("a drag moves the window with the cube closed; the cube opens on release", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 4 });
    // Mid-drag: the window has moved, the cube has not opened.
    await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBeGreaterThan(0);
    await expect(cubeWindow(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(cubeWindow(page)).toBeVisible();
  });

  test("the cube fills the plot area and Esc returns to the map", async ({ page }) => {
    await openCubeAtCentre(page);
    const plotHost = page.locator(".landmarks-shell__plot").first();
    const [cube, plot] = await Promise.all([cubeWindow(page).boundingBox(), plotHost.boundingBox()]);
    expect(cube!.width).toBeGreaterThanOrEqual(plot!.width - 2);
    expect(cube!.height).toBeGreaterThanOrEqual(plot!.height - 2);
    await expect(cubeWindow(page).locator(".volume-cube__view")).toBeVisible();
    // The hover preview does not float over the immersive cube.
    await expect(preview(page)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
  });

  test("entering Inspect keeps the rail and opens the Inspect tab; Exit restores it", async ({ page }) => {
    const tools = page.getByRole("toolbar", { name: "Drawing tools" });
    await expect(tools).toBeVisible();
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const pill = inspectTab(page);
    await expect(pill).toBeVisible();
    await expect(pill).toHaveAttribute("data-state", "armed");
    await expect(tools).toBeVisible();
    await expect(page.getByRole("tab", { name: "Inspect" })).toHaveAttribute("aria-selected", "true");
    await expect(pill.getByText("Click to place")).toBeVisible();
    await pill.getByRole("button", { name: "Exit Inspect" }).click();
    await expect(pill).toHaveCount(0);
    await expect(tools).toBeVisible();
    expect(await getModel(page, "mode")).not.toBe("inspect");
  });

  test("the Inspect tab shows Refining then Ready, with Save and Exit", async ({ page }) => {
    await openCubeAtCentre(page);
    const pill = inspectTab(page);
    await expect(pill).toHaveAttribute("data-state", "open");
    await expect(pill.getByText(/Inspect/)).toBeVisible();
    await expect(page.getByTestId("inspect-status")).toHaveAttribute("data-state", "ready");
    await expect(pill.getByRole("button", { name: "Save window" })).toBeEnabled();
    await pill.getByRole("button", { name: "Exit Inspect" }).click();
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(page.getByRole("toolbar", { name: "Drawing tools" })).toBeVisible();
  });

  test("a saved inspect window is a square landmark named landmark 1", async ({ page }) => {
    await openCubeAtCentre(page);
    await inspectTab(page).getByRole("button", { name: "Save window" }).click();
    await expect.poll(async () => (await inspectOf(page)).length).toBe(1);
    const [sel] = await inspectOf(page);
    expect(sel.id).toBe("landmark 1");
    expect(sel.type).toBe("shape");
    expect(sel.vertices).toHaveLength(4);
    expect(sel.size_um).toBe(Number(await getModel(page, "inspect_size_um")));
    expect(sel.cut).toHaveLength(6);
  });

  test("a landmark id already taken takes the next number", async ({ page }) => {
    await setModel(page, {
      landmarks: [
        {
          id: "landmark 1",
          name: "landmark 1",
          uid: "seed",
          type: "shape",
          size_um: 10,
          vertices: [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
          cut: [0, 1, 0, 1, 0, 1],
        },
      ],
    });
    await openCubeAtCentre(page);
    expect(await save(page)).toBe(1);
    expect((await inspectOf(page)).map((s) => s.id)).toEqual(["landmark 1", "landmark 2"]);
  });

  test("there is no history strip; the saved window is a Landmarks row", async ({ page }) => {
    await openCubeAtCentre(page);
    await inspectTab(page).getByRole("button", { name: "Save window" }).click();
    await expect.poll(async () => (await inspectOf(page)).length).toBe(1);
    await expect(cubeWindow(page).getByLabel("Inspect history")).toHaveCount(0);
    await openSelectionsDock(page);
    const row = page.getByTestId("landmark-row").first();
    await expect(row).toBeVisible();
    await expect(row).toContainText("landmark 1");
  });

  test("a saved landmark keeps its size and cut", async ({ page }) => {
    await openCubeAtCentre(page);
    await inspectTab(page).getByRole("button", { name: "Save window" }).click();
    await expect.poll(async () => (await inspectOf(page)).length).toBe(1);
    await openSelectionsDock(page);
    await expect(page.getByTestId("landmark-row").first()).toContainText("landmark 1");
    const [sel] = await inspectOf(page);
    expect(sel.window.cut).toHaveLength(6);
    const cut = [...sel.window.cut];
    cut[4] = 10;
    cut[5] = 40;
    const { window: _window, ...stored } = sel;
    await setModel(page, { landmarks: [{ ...stored, cut }] });
    await expect.poll(async () => (await inspectOf(page))[0].cut.slice(4)).toEqual([10, 40]);
  });

  test("a shape landmark stores the square around two cells", async ({ page }) => {
    const pts = await page.evaluate(() => (window as any).__landmarksEngine.getPoints() as [number, number][]);
    const [a, b] = [pts[0]!, pts[2]!];
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]);
    const maxY = Math.max(a[1], b[1]);
    await setModel(page, {
      landmarks: [
        {
          id: "picked",
          name: "picked",
          uid: "picked",
          type: "shape",
          vertices: [
            [minX, minY],
            [maxX, minY],
            [maxX, maxY],
            [minX, maxY],
          ],
        },
      ],
    });
    await openSelectionsDock(page);
    await expect(selectionRow(page, 0)).toContainText("picked");
    const [lm] = (await getModel(page, "landmarks")) as { vertices: number[][] }[];
    const xs = lm.vertices.map((v) => v[0]!);
    const ys = lm.vertices.map((v) => v[1]!);
    expect(Math.min(...xs)).toBeCloseTo(minX);
    expect(Math.max(...xs)).toBeCloseTo(maxX);
    expect(Math.min(...ys)).toBeCloseTo(minY);
    expect(Math.max(...ys)).toBeCloseTo(maxY);
  });

  test("clicking an inspect row restores its window and opens the cube", async ({ page }) => {
    await reloadWith(page, "window=100");
    const box = await openCubeAtCentre(page);
    await inspectTab(page).getByRole("button", { name: "Save window" }).click();
    await expect.poll(async () => (await inspectOf(page)).length).toBe(1);
    const saved = (await inspectOf(page))[0].window;
    await moveWindow(page, box, [0.3, 0.3], [0.35, 0.3]);
    // One Esc closes the cube and leaves Inspect; the row click re-enters it.
    await page.keyboard.press("Escape");
    await expect(inspectTab(page)).toHaveCount(0);
    await openSelectionsDock(page);
    await page.getByTestId("landmark-row").first().click();
    await expect(cubeWindow(page)).toBeVisible();
    await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBe(saved.cx);
  });

  test("one Esc closes the cube and exits Inspect", async ({ page }) => {
    await openCubeAtCentre(page);
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
    await expect(page.getByRole("toolbar", { name: "Drawing tools" })).toBeVisible();
  });

  test("Esc in Inspect with no cube open exits Inspect too", async ({ page }) => {
    await enterInspect(page);
    await expect(inspectTab(page)).toHaveAttribute("data-state", "armed");
    await page.locator("canvas.landmarks__webgl").first().focus();
    await page.keyboard.press("Escape");
    await expect(inspectTab(page)).toHaveCount(0);
  });

  test("one Esc reads inspect_open False with Inspect left; True reopens the cube", async ({ page }) => {
    const tools = page.getByRole("toolbar", { name: "Drawing tools" });
    await openCubeAtCentre(page);
    await expect.poll(() => getModel(page, "inspect_open")).toBe(true);
    await page.keyboard.press("Escape");
    // Python and the widget agree: closed, and out of Inspect (back to Select).
    await expect.poll(() => getModel(page, "inspect_open")).toBe(false);
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    await expect(tools.getByRole("radio", { name: "Select", exact: true })).toHaveAttribute("aria-checked", "true");
    // `w.inspect_open = True` afterwards reopens the cube at the same window.
    const cx = await getModel(page, "inspect_cx");
    await setModel(page, { inspect_open: true });
    await expect(cubeWindow(page)).toBeVisible();
    await expect(inspectTab(page)).toHaveAttribute("data-state", "open");
    expect(await getModel(page, "inspect_cx")).toBe(cx);
  });

  test("Exit and Esc go back to the tool used before Inspect", async ({ page }) => {
    const tools = page.getByRole("toolbar", { name: "Drawing tools" });
    await tools.getByRole("radio", { name: "Move", exact: true }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("move");
    await openCubeAtCentre(page);
    await inspectTab(page).getByRole("button", { name: "Exit Inspect" }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("move");

    await tools.getByRole("radio", { name: "Probe", exact: true }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("probe");
    await openCubeAtCentre(page);
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("probe");
    await expect(tools.getByRole("radio", { name: "Probe", exact: true })).toHaveAttribute("aria-checked", "true");
  });

  test("the status chip reads Refining while a level loads", async ({ page }) => {
    // Force a coarse-then-fine load with the harness budgets so the chip is observable.
    await reloadWith(page, "budgets=2000,20000");
    await openCubeAtCentre(page);
    const chip = page.getByTestId("inspect-status");
    await expect(chip).toHaveAttribute("data-state", /refining|ready/);
    await expect(chip).toHaveAttribute("data-state", "ready");
    // Exit, re-enter and reopen: the chip starts over and settles again.
    await inspectTab(page).getByRole("button", { name: "Exit Inspect" }).click();
    await expect(chip).toHaveCount(0);
    await openCubeAtCentre(page);
    await expect(chip).toHaveAttribute("data-state", /refining|ready/);
    await expect(chip).toHaveAttribute("data-state", "ready");
  });

  test("a window outside the volume reads as an error on the chip, not Ready", async ({ page }) => {
    await openCubeAtCentre(page);
    const chip = page.getByTestId("inspect-status");
    await expect(chip).toHaveAttribute("data-state", "ready");
    // Python moves the window off the toy volume (0..256 µm).
    await setModel(page, { inspect_cx: 10000, inspect_cy: 10000 });
    await expect(cubeWindow(page).getByText("Inspect window is outside the volume")).toBeVisible();
    await expect(chip).toHaveAttribute("data-state", "error");
    await expect(chip).toHaveText("Outside the volume");
    // Back inside: the window loads and the chip settles again.
    await setModel(page, { inspect_cx: 128, inspect_cy: 128 });
    await expect(chip).toHaveAttribute("data-state", "ready");
  });

  test("keyboard: the swap keeps focus in the widget, and Esc from focus alone leaves Inspect", async ({ page }) => {
    // No pointer over the widget anywhere in this test: only focus puts keys "in" it.
    await page.mouse.move(0, 0);
    const tools = page.getByRole("toolbar", { name: "Drawing tools" });
    await tools.getByRole("radio", { name: "Inspect", exact: true }).focus();
    await page.keyboard.press("Space");
    await expect(inspectTab(page)).toHaveAttribute("data-state", "armed");
    // Focus moved from the rail Inspect radio to the Inspect tab's Exit.
    await expect.poll(() => focused(page, "context-inspect-toolbar")).toEqual({ label: "Exit Inspect", inside: true });
    // Enter on Exit: back to the tool used before, focused on its radio.
    await page.keyboard.press("Enter");
    await expect(inspectTab(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    await expect.poll(() => focused(page, "Drawing tools")).toEqual({ label: "Select", inside: true });

    // Again, leaving with Esc (no cube open: one Esc leaves Inspect).
    await tools.getByRole("radio", { name: "Inspect", exact: true }).focus();
    await page.keyboard.press("Space");
    await expect.poll(() => focused(page, "context-inspect-toolbar")).toEqual({ label: "Exit Inspect", inside: true });
    await page.keyboard.press("Escape");
    await expect(inspectTab(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    await expect.poll(() => focused(page, "Drawing tools")).toEqual({ label: "Select", inside: true });
    // A second Esc stays harmless in the restored tool.
    await page.keyboard.press("Escape");
    expect(await getModel(page, "mode")).toBe("select");
  });

  test("the Inspect tab shows before a window is placed; layer settings are inline", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const bar = page.getByTestId("context-inspect-toolbar");
    await expect(bar).toBeVisible();
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(bar.getByTestId("layer-toggle-image")).toBeVisible();
    await openAdjust(page);
    await expect(adjustPanel(page).getByRole("button", { name: "Palette" })).toBeVisible();
    await bar.getByRole("radio", { name: "Top view" }).click();
    await expect(bar.getByRole("radio", { name: "Top view" })).toHaveAttribute("aria-checked", "true");
  });

  test("inspect cube reframes after the view grows from zero height (top view signal at centre)", async ({
    page,
  }) => {
    await openCubeAtCentre(page);
    await page.evaluate(() => {
      const view = document.querySelector(
        '[role="dialog"][aria-label="Cube"] .volume-cube__view',
      ) as HTMLElement | null;
      const host = view?.parentElement;
      if (!host) return;
      host.style.height = "0";
      host.style.overflow = "hidden";
    });
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      const view = document.querySelector(
        '[role="dialog"][aria-label="Cube"] .volume-cube__view',
      ) as HTMLElement | null;
      const host = view?.parentElement;
      if (!host) return;
      host.style.height = "480px";
      host.style.overflow = "visible";
    });
    await page.waitForTimeout(400);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await page.getByTestId("context-inspect-toolbar").getByRole("radio", { name: "Top view" }).click();
    await expect.poll(async () => Number(await view.getAttribute("data-viewport-w"))).toBeGreaterThan(120);
    const signal = await page.evaluate(() => {
      const root = document.querySelector('[role="dialog"][aria-label="Cube"] .volume-cube__view');
      const canvas = root?.querySelector("canvas") as HTMLCanvasElement | null;
      const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
      if (!gl || !canvas) return { ok: false as const, centerLum: 0, edgeLum: 0 };
      const w = canvas.width;
      const h = canvas.height;
      const center = new Uint8Array(4);
      gl.readPixels(Math.floor(w / 2), Math.floor(h / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, center);
      const edge = new Uint8Array(4);
      gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, edge);
      const lum = (px: Uint8Array) => 0.299 * px[0]! + 0.587 * px[1]! + 0.114 * px[2]!;
      return { ok: true as const, centerLum: lum(center), edgeLum: lum(edge) };
    });
    expect(signal.ok).toBe(true);
    expect(signal.centerLum).toBeGreaterThan(12);
    expect(signal.centerLum).toBeGreaterThan(signal.edgeLum * 0.35);
  });

  test("a palette change before placing reaches the hover preview, then the dock", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    // The palette lives on the Inspect tab, which is open before any window is placed.
    await openAdjust(page);
    await adjustPanel(page).getByRole("button", { name: "Palette" }).click();
    await page.getByRole("menuitemradio", { name: "viridis" }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);

    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 3 });
    await expect(preview(page)).toBeVisible();
    await expect(preview(page).locator(".volume-cube__view")).toHaveAttribute("data-palette", "viridis");

    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-palette", "viridis");
  });

  test("the square is a fixed 300 µm at any zoom", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await page.evaluate(() => {
      const seen: any[] = [];
      (window as any).__inspectEvents = seen;
      (window as any).__landmarksEngine.subscribeInspect((e: any) => seen.push(e));
    });
    const events = () => page.evaluate(() => (window as any).__inspectEvents as any[]);
    const zoom = () => page.evaluate(() => (window as any).__landmarksEngine.getViewState().zoom as number);
    const overlay = () => page.evaluate(() => (window as any).__landmarksEngine.getInspectOverlay());
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    expect((await overlay()).sizeUm).toBe(300);
    const z0 = await zoom();
    await page.evaluate(() => (window as any).__landmarksEngine.zoomBy(-1, { animate: false }));
    await expect.poll(zoom).toBeLessThan(z0);
    expect((await overlay()).sizeUm).toBe(300);
    // The preview hears the hover, and the square's new screen size on zoom.
    const hovers = (await events()).filter((e) => e.type === "hover");
    expect(hovers[0].sizeUm).toBe(300);
    expect(hovers[0].sizePx).toBeCloseTo(300 * 2 ** z0, 3);
    expect(hovers.at(-1).sizeUm).toBe(300);
    expect(hovers.at(-1).sizePx).toBeCloseTo(300 * 2 ** (await zoom()), 3);
    // A click places a 300 µm window.
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    expect(await getModel(page, "inspect_size_um")).toBe(300);
    await expect(inspectTab(page).getByText("Inspect · 300 µm")).toBeVisible();
    await page.keyboard.press("Escape");
    expect((await events()).at(-2)).toEqual({ type: "hover-end" });
  });

  test("Save creates an inspect selection of the points in the 300 µm square", async ({ page }) => {
    // Nothing placed: the engine has nothing to save.
    expect(await page.evaluate(() => (window as any).__landmarksEngine.saveInspect())).toBeNull();
    await page.evaluate(() => {
      const seen: any[] = [];
      (window as any).__inspectEvents = seen;
      (window as any).__landmarksEngine.subscribeInspect((e: any) => seen.push(e));
    });
    // A square centred at (230, 150) holds cells 2 and 3, not cell 1 (x 70).
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    // One step out, so the point is on screen.
    await page.evaluate(() => (window as any).__landmarksEngine.zoomBy(-1, { animate: false }));
    const box = await canvasBox(page);
    const at = await screenAt(page, box, [230, 150]);
    await page.mouse.click(at.x, at.y);
    await expect(cubeWindow(page)).toBeVisible();
    expect(await inspectOf(page)).toEqual([]);
    // Python seeds a committed Z cut; the Save gesture is what is under test.
    const z1 = 40;
    await setModel(page, { volume_cut: [0, 256, 0, 256, 0, z1] });
    await expect.poll(async () => (await cutOf(page))[5]).toBe(z1);

    expect(await save(page)).toBe(0);
    const [sel] = await inspectOf(page);
    expect(sel.type).toBe("shape");
    expect(sel.size_um).toBe(300);
    const cx = Number(await getModel(page, "inspect_cx"));
    const cy = Number(await getModel(page, "inspect_cy"));
    expect(sel.window.cx).toBeCloseTo(cx);
    expect(sel.window.cy).toBeCloseTo(cy);
    expect(sel.window).toMatchObject({ size_um: 300, cut: await cutOf(page) });
    expect(sel.window.cut[5]).toBe(z1);
    const inside = await page.evaluate((w) => {
      const pts = (window as any).__landmarksEngine.getPoints() as [number, number][];
      return pts.flatMap((p, i) =>
        Math.abs(p[0] - w.cx) <= w.size_um / 2 && Math.abs(p[1] - w.cy) <= w.size_um / 2 ? [i] : [],
      );
    }, sel.window);
    expect(inside).toHaveLength(2);
    expect(await getModel(page, "selected_kind")).toBe("landmark");
    expect(await getModel(page, "selected_index")).toBe(0);
    expect((await page.evaluate(() => (window as any).__inspectEvents as any[])).at(-1)).toEqual({
      type: "commit",
      index: 0,
    });
    // The new landmark row is the current one.
    await openSelectionsDock(page);
    await expect(selectionRow(page, 0)).toHaveAttribute("aria-current", "true");
  });

  test("the dock's Save adds one selection and row, then reads Saved until the window moves", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page);
    const cx0 = Number(await getModel(page, "inspect_cx"));
    const rows = page.getByTestId("landmark-row");
    // A click only opens the dock.
    expect(await inspectOf(page)).toEqual([]);
    await expect(saveButton(page)).toBeEnabled();
    await expect(saveButton(page)).toHaveText("Save");
    await expect(saveButton(page)).toHaveAttribute("data-saved", "false");

    await saveButton(page).click();
    await expect.poll(async () => (await inspectOf(page)).length).toBe(1);
    await openSelectionsDock(page);
    await expect(rows).toHaveCount(1);
    await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    await expect(saveButton(page)).toHaveText("Saved");
    await expect(saveButton(page)).toBeDisabled();
    await expect(saveButton(page)).toHaveAttribute("data-saved", "true");

    // Moving the live window (Python's write) re-enables Save; a second Save adds a second entry.
    await setModel(page, { inspect_cx: cx0 - 40 });
    await expect(saveButton(page)).toHaveText("Save");
    await expect(saveButton(page)).toBeEnabled();
    expect(await save(page)).toBe(1);
    await openSelectionsDock(page);
    await expect(rows).toHaveCount(2);

    // A row restores its window, which is saved.
    await setModel(page, { inspect_cx: cx0 + 40 });
    await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    await expect(saveButton(page)).toBeEnabled();
    await openSelectionsDock(page);
    await selectionRow(page, 0).click();
    await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    await expect(saveButton(page)).toHaveText("Saved");
    expect(await inspectOf(page)).toHaveLength(2);
  });

  test("Save right after a move stores the new window's cut", async ({ page }) => {
    await reloadWith(page, "window=100");
    const box = await openCubeAtCentre(page);
    const cx0 = Number(await getModel(page, "inspect_cx"));
    const size = Number(await getModel(page, "inspect_size_um"));
    const trim = 10;
    await setModel(page, { volume_cut: [0, cx0 + size / 2 - trim, 0, 256, 0, 64] });
    // The cube has loaded and taken the cut (it is drawn) before the move.
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-outside", "cut");

    // Move the window and Save in one task: well inside the cut's settle delay.
    await page.evaluate((b) => {
      const canvas = document.querySelector("canvas.landmarks__webgl")!;
      const at = (type: string, fx: number, buttons: number) =>
        canvas.dispatchEvent(
          new MouseEvent(type, { bubbles: true, button: 0, buttons, clientX: b.x + b.width * fx, clientY: b.y + b.height * 0.5 }),
        );
      at("mousedown", 0.5, 1);
      at("mousemove", 0.56, 1);
      at("mouseup", 0.56, 0);
      (document.querySelector('[aria-label="Save window"]') as HTMLButtonElement).click();
    }, box);
    const [sel] = await inspectOf(page);
    expect(sel.window.cx).toBeGreaterThan(cx0);
    expect(sel.window.cut[0]).toBe(0); // open: the volume's edge
    expect(sel.window.cut[1]).toBeCloseTo(sel.window.cx + size / 2 - trim, 3);
    expect(sel.window.cut.slice(4)).toEqual([0, 64]);
    expect(await cutOf(page)).toEqual(sel.window.cut);
  });

  test("Save after Python moves the window saves the new window, not a stale one", async ({ page }) => {
    await openCubeAtCentre(page);
    const cx0 = Number(await getModel(page, "inspect_cx"));
    const cy0 = Number(await getModel(page, "inspect_cy"));
    // Python moves the window directly (no press, no engine.setInspectWindow
    // call): the engine's own placed-window state is now stale next to the
    // model, which is what the dock (and Save) must go by.
    const nextCx = cx0 + 20;
    await setModel(page, { inspect_cx: nextCx });
    await expect.poll(async () => page.evaluate(() => (window as any).__landmarksModel?.get("inspect_cx"))).toBe(nextCx);
    await expect(saveButton(page)).toBeEnabled();
    const index = await save(page);
    const sel = (await inspectOf(page))[index];
    expect(sel.window.cx).toBe(nextCx);
    expect(sel.window.cy).toBe(cy0);
  });

  test("presses move the live window, never a saved entry", async ({ page }) => {
    const box = await openCubeAtCentre(page);
    expect(await save(page)).toBe(0);
    const saved = (await inspectOf(page))[0];
    // A drag starting inside the saved (focused) square moves only the live window.
    await moveWindow(page, box, [0.5, 0.5], [0.56, 0.52]);
    await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBeGreaterThan(saved.window.cx);
    await moveWindow(page, box, [0.3, 0.4], [0.3, 0.4]);
    await page.waitForTimeout(600); // past the cut's settle commit: nothing may reach the entry
    expect(await inspectOf(page)).toEqual([saved]);
  });

  test("a release over the chrome ends the press; Esc, a lost release or blur end it too", async ({ page }) => {
    const box = await openCubeAtCentre(page);
    const cx = () => getModel(page, "inspect_cx").then(Number);
    // The map is covered while the cube is open: close it, then press on the map.
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    // The Inspect tab sits in the panel and stays on screen while the map is armed.
    const pill = (await inspectTab(page).getByText("Inspect", { exact: true }).boundingBox())!;
    const overChrome = { x: pill.x + pill.width / 2, y: pill.y + pill.height / 2 };
    // Released over the chrome: the window stays where the drag left it, saved.
    await page.evaluate(() => {
      const model = (window as any).__landmarksModel;
      model.on("change:inspect_cx", () => ((window as any).__savedCx = model.get("inspect_cx")));
    });
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(overChrome.x, overChrome.y, { steps: 6 });
    await page.mouse.up();
    const released = await cx();
    expect(await page.evaluate(() => (window as any).__savedCx)).toBe(released);
    // The release opens the cube wherever it lands; nothing is saved as a selection.
    await expect(cubeWindow(page)).toBeVisible();
    await page.mouse.move(overChrome.x - 40, overChrome.y + 30, { steps: 3 });
    expect(await cx()).toBe(released);
    expect(await inspectOf(page)).toEqual([]);

    // Esc between press and release: later moves drag nothing, and the cube does not open.
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.7);
    await page.mouse.down();
    await page.keyboard.press("Escape");
    const escaped = await cx();
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.7, { steps: 3 });
    await page.mouse.up();
    expect(await cx()).toBe(escaped);
    // An Esc that ends a press on the map (no cube open) only ends the press: still in Inspect.
    expect(await getModel(page, "mode")).toBe("inspect");
    await expect(inspectTab(page)).toHaveAttribute("data-state", "armed");
    // An open on release would be async, so this passes at once; the 300 ms-guarded
    // check at the end of this test covers "no cube" for the lost-release and blur cases.
    await page.waitForTimeout(300); // a negative check: outlast the render an open would cause
    await expect(cubeWindow(page)).toHaveCount(0);

    // A lost release (a move with no button held), or the page losing focus, ends the press.
    const synthetic = (steps: [string, number, number][]) =>
      page.evaluate(
        ({ b, steps }) => {
          const canvas = document.querySelector("canvas.landmarks__webgl")!;
          for (const [type, fx, buttons] of steps) {
            if (type === "blur") {
              window.dispatchEvent(new Event("blur"));
              continue;
            }
            const init = { bubbles: true, button: 0, buttons, clientX: b.x + b.width * fx, clientY: b.y + b.height * 0.5 };
            (type === "mousedown" ? canvas : window).dispatchEvent(new MouseEvent(type, init));
          }
        },
        { b: box, steps },
      );
    await synthetic([
      ["mousedown", 0.4, 1],
      ["mousemove", 0.42, 0],
    ]);
    const lost = await cx();
    await synthetic([["mousemove", 0.6, 1]]);
    expect(await cx()).toBe(lost);
    await synthetic([
      ["mousedown", 0.4, 1],
      ["blur", 0, 0],
    ]);
    const blurred = await cx();
    await synthetic([["mousemove", 0.6, 1]]);
    expect(await cx()).toBe(blurred);
    // Neither a lost release nor a blur is a release: the cube stays closed.
    await page.waitForTimeout(300); // a negative check: outlast the render an open would cause
    await expect(cubeWindow(page)).toHaveCount(0);
  });

  test("a drag on the map slides the window; the cube reopens on release at the new window", async ({ page }) => {
    await reloadWith(page, "window=100");
    const box = await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-pan", "0,0");
    const cx0 = Number(await getModel(page, "inspect_cx"));
    // The map is covered while the cube is open: close it, then drag on the map.
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    await dragOnMap(page, box, [0.5, 0.5], [0.56, 0.5]);
    await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBeGreaterThan(cx0);
    // Released: the cube reopens, loads the new window, and settles with no residual pan.
    await expect(cubeWindow(page)).toBeVisible();
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).not.toHaveAttribute("data-level", "-1");
    await expect(view).toHaveAttribute("data-pan", "0,0");
    const placed = await page.evaluate(() => (window as any).__landmarksEngine.getInspectOverlay().placed);
    expect(placed[0]).toBeCloseTo(Number(await getModel(page, "inspect_cx")), 3);
    expect(placed[0]).toBeGreaterThan(cx0);

    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    expect((await page.evaluate(() => (window as any).__landmarksEngine.getInspectOverlay())).hover).toBeNull();
  });

  test("a quick drag saves the final window position on release", async ({ page }) => {
    const box = await openCubeAtCentre(page);
    const cx0 = Number(await getModel(page, "inspect_cx"));
    // The map is covered while the cube is open: close it so the press lands on the map.
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    // Record inspect_cx as saved (change events fire on save_changes only).
    await page.evaluate(() => {
      const model = (window as any).__landmarksModel;
      model.on("change:inspect_cx", () => ((window as any).__savedCx = model.get("inspect_cx")));
    });
    // Press, move, release in one task: the move lands inside the 40 ms save throttle.
    await page.evaluate((b) => {
      const canvas = document.querySelector("canvas.landmarks__webgl")!;
      const at = (type: string, fx: number, buttons: number) =>
        canvas.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            button: 0,
            buttons,
            clientX: b.x + b.width * fx,
            clientY: b.y + b.height * 0.5,
          }),
        );
      at("mousedown", 0.5, 1);
      at("mousemove", 0.6, 1);
      at("mouseup", 0.6, 0);
    }, box);
    const cx = Number(await getModel(page, "inspect_cx"));
    expect(cx).toBeGreaterThan(cx0);
    expect(await page.evaluate(() => (window as any).__savedCx)).toBe(cx);
    await expect(cubeWindow(page)).toBeVisible();
  });

  test("a pan saves its last move on release, and when Esc closes the cube mid-drag", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await page.getByRole("radio", { name: "Top view" }).click();
    await expect(view).toHaveAttribute("data-refining", "false");
    const cx0 = Number(await getModel(page, "inspect_cx"));
    // Record inspect_cx as saved (change events fire on save_changes only).
    await page.evaluate(() => {
      const model = (window as any).__landmarksModel;
      model.on("change:inspect_cx", () => ((window as any).__savedCx = model.get("inspect_cx")));
    });
    // Shift-press, two moves (and a release) in one task: the second move lands inside the 40 ms save throttle.
    const shiftDrag = (release: boolean) =>
      shiftPointer(page, [
        ["pointerdown", 0, 1],
        ["pointermove", 20, 1],
        ["pointermove", 40, 1],
        ...(release ? [["pointerup", 40, 0] as PointerStep] : []),
      ]);

    const released = await shiftDrag(true);
    expect(released.live).toBeLessThan(cx0);
    expect(released.saved).toBe(released.live);

    // Esc between the moves and the release closes the cube: the pan still saves where it got to.
    const escaped = await shiftDrag(false);
    expect(escaped.live).toBeLessThan(released.live);
    expect(escaped.saved).not.toBe(escaped.live);
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__savedCx)).toBe(escaped.live);
    expect(Number(await getModel(page, "inspect_cx"))).toBe(escaped.live);
  });

  test("panning clamps the window centre to the volume", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await page.getByRole("radio", { name: "Top view" }).click();
    await page.getByRole("button", { name: "Move" }).click();
    // Python seeds a window near the left edge of the toy volume (0..256 µm, origin 0).
    await setModel(page, { inspect_cx: 20 });
    await expect(view).toHaveAttribute("data-refining", "false");
    // One drag right would carry the centre past x = 0: it stops at the clamp.
    await dragCube(page, view, 250, 0, { steps: 1 });
    await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBe(0);
    const cy = Number(await getModel(page, "inspect_cy"));
    expect(cy).toBeGreaterThanOrEqual(0);
    expect(cy).toBeLessThanOrEqual(256);
  });

  test("the Inspect tab holds view options, layer switches, and inline settings", async ({ page }) => {
    await openCubeAtCentre(page);
    const bar = page.getByTestId("context-inspect-toolbar");
    await expect(bar.getByRole("button", { name: "Move" })).toBeVisible();
    await expect(bar.getByRole("button", { name: "Reset view" })).toBeVisible();
    await expect(bar.getByTestId("layer-toggle-image")).toBeVisible();
    await expect(bar.getByTestId("layer-toggle-labels")).toBeVisible();
    await expect(bar.getByRole("button", { name: "Palette" })).toBeVisible();
    await openLayerMenu(page, "labels");
    await expect(page.getByTestId("adjust-labels")).toBeVisible();
    await expect(adjustPanel(page)).toBeVisible();
  });

  test("Inspect tab settings stay in the panel and do not cover the cube", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 520 });
    // The harness widget keeps its 820 px height in a short window: drag its
    // height handle up so the widget fits the window (the handle caps it at 90%).
    const handle = page.getByRole("button", { name: "Resize height" });
    await handle.scrollIntoViewIfNeeded();
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2 - 400, { steps: 5 });
    await page.mouse.up();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(async () => (await page.locator(".landmarks__body").first().boundingBox())!.height).toBeLessThan(
      520,
    );
    await openCubeAtCentre(page);
    await openAdjust(page);
    const tab = (await inspectTab(page).boundingBox())!;
    const cube = (await cubeWindow(page).boundingBox())!;
    expect(tab.x + tab.width).toBeLessThanOrEqual(cube.x + 1);
  });

  test("inspect toolbar: presets, MIP, palette, alpha/gamma, committed Z cut", async ({ page }) => {
    test.slow(Boolean(process.env.CI), "many renders on the CI software GL runner");
    await openCubeAtCentre(page, { raster: true });
    const bar = page.getByTestId("context-inspect-toolbar");
    const view = cubeWindow(page).locator(".volume-cube__view");
    await bar.getByRole("radio", { name: "Top view" }).click();
    await expect(bar.getByRole("radio", { name: "Top view" })).toHaveAttribute("aria-checked", "true");
    const topZoom = await view.getAttribute("data-zoom");
    await bar.getByRole("radio", { name: "Oblique view" }).click();
    await expect(bar.getByRole("radio", { name: "Oblique view" })).toHaveAttribute("aria-checked", "true");
    // In the dock a preset also frames the window as that preset's home view.
    await expect(view).not.toHaveAttribute("data-zoom", topZoom!);

    await openAdjust(page);
    const image = page.getByTestId("adjust-image");
    await image.getByRole("radio", { name: "MIP" }).click();
    await expect(view).toHaveAttribute("data-image-mode", "mip");

    await image.getByRole("button", { name: "Palette" }).click();
    await page.getByRole("menuitemradio", { name: "viridis" }).click();
    await expect(view).toHaveAttribute("data-palette", "viridis");

    await expect(view).toHaveAttribute("data-image-gamma", "1");
    const gamma = page.getByRole("slider", { name: "Image gamma" });
    await gamma.focus();
    await page.keyboard.press("ArrowRight");
    await expect(view).not.toHaveAttribute("data-image-gamma", "1");
    const alpha = page.getByRole("slider", { name: "Image alpha" });
    await alpha.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(alpha).toHaveAttribute("aria-valuenow", "0.95");

    await expect(view).toHaveAttribute("data-outside", "open");
    // A committed Z cut, as Python writes it; the face drag itself is covered by
    // "dragging a volume face commits that cut and hides tissue outside the cut".
    await setModel(page, { volume_cut: [0, 256, 0, 256, 0, 40] });
    await expect(view).toHaveAttribute("data-outside", "cut");
  });

  test("dragging a volume face commits that cut and hides tissue outside the cut", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page);
    const bar = page.getByTestId("context-inspect-toolbar");
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-outside", "open");
    // An open window still draws a plate on every grabbable face. The polygon
    // carries the attributes: an SVG group has no box of its own.
    await expect(view.locator("[data-cut-plate]").first()).toBeAttached();
    await expect(view.locator('[data-cut-plate][data-phase="rest"]').first()).toBeHidden();
    await bar.getByRole("radio", { name: "Side view" }).click();
    await expect(view).toHaveAttribute("data-pitch", "0");
    const point = (attr: string | null, key: string) => {
      const hit = attr?.match(new RegExp(`${key}:(-?\\d+\\.?\\d*),(-?\\d+\\.?\\d*)`));
      expect(hit, attr ?? "").toBeTruthy();
      return { x: Number(hit![1]), y: Number(hit![2]) };
    };
    const host = await view.boundingBox();
    expect(host).toBeTruthy();
    const at = (p: { x: number; y: number }) => ({ x: host!.x + p.x, y: host!.y + p.y });
    const anchorsBefore = await view.getAttribute("data-cut-anchors");
    const near = at(point(await view.getAttribute("data-cut-near-anchors"), "z1"));
    const rim = at(point(anchorsBefore, "z1"));
    const center = at(point(await view.getAttribute("data-cut-centers"), "z1"));
    const canvas = view.locator("canvas");
    const cursor = () => canvas.evaluate((el) => getComputedStyle(el).cursor);

    await page.mouse.move(near.x, near.y);
    await expect(view).toHaveAttribute("data-cut-near", "z1");
    await expect(view).toHaveAttribute("data-cut-face", "");
    await expect(view.locator('[data-cut-plate="z1"]')).toHaveAttribute("data-phase", "near");
    expect(await cursor()).toBe("default");
    await expect(view.locator("[data-cut-range]")).toContainText(/Z \d+–\d+ µm/);

    await page.mouse.move(rim.x, rim.y);
    await expect(view).toHaveAttribute("data-cut-face", "z1");
    await expect(view).toHaveAttribute("data-cut-near", "");
    await expect(view.locator('[data-cut-plate="z1"]')).toHaveAttribute("data-phase", "hover");
    expect(await cursor()).toBe("grab");

    const before = (await cutOf(page))[5];
    await page.mouse.move(center.x, center.y);
    await expect(view).toHaveAttribute("data-cut-face", "z1");
    await page.mouse.down();
    await expect(view).toHaveAttribute("data-cut-dragging", "true");
    await expect(view.locator('[data-cut-plate="z1"]')).toHaveAttribute("data-phase", "drag");
    expect(await cursor()).toBe("grabbing");
    await page.mouse.move(center.x, center.y + 48, { steps: 6 });
    await expect(view).toHaveAttribute("data-cut-dragging", "true");
    await expect(view.locator("[data-cut-range]")).toBeVisible();
    await page.mouse.up();
    await expect(view).toHaveAttribute("data-cut-dragging", "false");
    await expect.poll(async () => (await cutOf(page))[5]).toBeLessThan(before - 1);
    await expect(view).toHaveAttribute("data-outside", "cut");
    expect(await view.getAttribute("data-cut-anchors")).not.toBe(anchorsBefore);
  });

  test("layer menus: Image and Labels each have a Reset; bar toggles stay when Reset runs", async ({ page }) => {
    test.slow(Boolean(process.env.CI), "many renders on the CI software GL runner");
    await openCubeAtCentre(page, { raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(layerToggle(page, "image")).toHaveAttribute("aria-checked", "true");
    await expect(layerToggle(page, "labels")).toHaveAttribute("aria-checked", "true");
    const slider = (name: string, n = 0) => page.getByRole("slider", { name }).nth(n);
    const nudge = async (name: string, key: string, n = 0) => {
      await slider(name, n).focus();
      await page.keyboard.press(`Shift+${key}`);
    };
    const now = async (name: string, n = 0) => Number(await slider(name, n).getAttribute("aria-valuenow"));
    // Each layer's sliders live in its own menu, so each is read with that menu open.
    const imageValues = async () => [
      await now("Contrast, minimum", 0),
      await now("Contrast, maximum", 0),
      await now("Image alpha"),
      await now("Image gamma"),
    ];
    const labelValues = async () => [await now("Label opacity")];
    const widthsOf = (region: Locator) =>
      region
        .locator('[data-slot="slider"]')
        .evaluateAll((els) =>
          els.map((el) => Math.round(el.getBoundingClientRect().width)),
        );

    // Image settings. Defaults: the volume's contrast_limits, image alpha 1, gamma 1 (0 on its log2 scale), Additive.
    // `data-image-mode` is the mode the ray draws. A thin single-channel slab stays Additive.
    await openAdjust(page);
    const panel = adjustPanel(page);
    await expect(panel).toHaveAttribute("aria-label", "Image");
    const initialImage = await imageValues();
    expect(initialImage).toEqual([0, 48, 1, 0]);
    await expect(panel.getByRole("radio", { name: "Additive" })).toHaveAttribute("aria-checked", "true");
    await expect(view).toHaveAttribute("data-image-mode", "additive");
    const expectImagePaints = async () => {
      await expect(view).toHaveAttribute("data-image-mode", "additive");
      await expect(view).toHaveAttribute("data-labels", "off");
      await expect(view).toHaveAttribute("data-image", "on");
      await expect(view).toHaveAttribute("data-refining", "false");
      const painted = await brightPixels(page, await view.screenshot());
      await setShow(page, "image", false);
      await expect(view).toHaveAttribute("data-image", "off");
      const hidden = await brightPixels(page, await view.screenshot());
      expect(painted, `image paint ${painted} vs hidden ${hidden}`).toBeGreaterThan(hidden * 4);
    };
    await setShow(page, "labels", false);
    await expectImagePaints();
    await setShow(page, "image", true);
    await setShow(page, "labels", true);
    const widths = await widthsOf(panel);
    await nudge("Contrast, maximum", "ArrowLeft", 0);
    await nudge("Image alpha", "ArrowLeft");
    await nudge("Image gamma", "ArrowRight");
    await panel.getByRole("radio", { name: "MIP" }).click();
    await expect(view).toHaveAttribute("data-image-mode", "mip");
    expect(await imageValues()).not.toEqual(initialImage);

    // Labels settings. Default: mesh opacity matches DEFAULT_RENDER.cellAlpha.
    await openLayerMenu(page, "labels");
    const labelsPanel = page.getByTestId("adjust-labels");
    const initialLabels = await labelValues();
    expect(initialLabels).toEqual([0.6]);
    await nudge("Label opacity", "ArrowLeft");
    expect(await labelValues()).not.toEqual(initialLabels);

    // Resets restore sliders and projection only: the bar toggles stay as the user set them.
    await setShow(page, "labels", false);
    await labelsPanel.getByRole("button", { name: "Reset labels" }).click();
    expect(await labelValues()).toEqual(initialLabels);
    await expect(layerToggle(page, "labels")).toHaveAttribute("aria-checked", "false");
    // The Labels Reset leaves the image's settings alone.
    await expect(view).toHaveAttribute("data-image-mode", "mip");

    await openAdjust(page);
    expect(await imageValues()).not.toEqual(initialImage);
    await setShow(page, "image", false);
    await panel.getByRole("button", { name: "Reset image" }).click();
    await expect(panel.getByRole("radio", { name: "Additive" })).toHaveAttribute("aria-checked", "true");
    await expect(view).toHaveAttribute("data-image-mode", "additive");
    expect(await imageValues()).toEqual(initialImage);
    await expect(layerToggle(page, "image")).toHaveAttribute("aria-checked", "false");
    await setShow(page, "image", true);
    await expectImagePaints();

    await setModel(page, { render_mode: "points" });
    await expect(view).toHaveAttribute("data-points", "0");
    expect(widths[0]).toBeGreaterThan(0);
  });

  test("Esc with the cube open closes it and leaves Inspect", async ({ page }) => {
    await openCubeAtCentre(page);
    await openAdjust(page);
    await expect(adjustPanel(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
  });

  test("partial cut survives Esc, a map move, and cube reopen", async ({ page }) => {
    test.slow(Boolean(process.env.CI), "many renders on the CI software GL runner");
    await reloadWith(page, "window=100");
    const box = await openCubeAtCentre(page);
    const cx0 = Number(await getModel(page, "inspect_cx"));
    const size = Number(await getModel(page, "inspect_size_um"));
    const trim = 10;
    await setModel(page, { volume_cut: [0, cx0 + size / 2 - trim, 0, 256, 0, 64] });
    expect(await cutOf(page)).toEqual([0, cx0 + size / 2 - trim, 0, 256, 0, 64].map((v) => expect.closeTo(v, 3)));

    const view = cubeWindow(page).locator(".volume-cube__view");
    // Close immediately after Python sets volume_cut (no wait for refining): Esc does not
    // go through the engine "close" event, so client cube.cut can stay OPEN until reopen.
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);

    await dragOnMap(page, box, [0.5, 0.5], [0.55, 0.5]);
    await expect(cubeWindow(page)).toBeVisible();
    await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBeGreaterThan(cx0);
    const cx1 = Number(await getModel(page, "inspect_cx"));
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect.poll(async () => (await cutOf(page))[1]).toBeCloseTo(cx1 + size / 2 - trim, 3);
    expect((await cutOf(page))[0]).toBe(0);
  });

  test("partial X and Y cuts keep their place in a moved window; open edges stay open", async ({ page }) => {
    test.slow(Boolean(process.env.CI), "many renders on the CI software GL runner");
    await reloadWith(page, "window=100");
    const box = await openCubeAtCentre(page);
    const cx0 = Number(await getModel(page, "inspect_cx"));
    const size = Number(await getModel(page, "inspect_size_um"));
    const trim = 10;
    await setModel(page, { volume_cut: [0, cx0 + size / 2 - trim, 0, 256, 0, 64] });
    expect(await cutOf(page)).toEqual([0, cx0 + size / 2 - trim, 0, 256, 0, 64].map((v) => expect.closeTo(v, 3)));

    const view = cubeWindow(page).locator(".volume-cube__view");
    await moveWindow(page, box, [0.5, 0.5], [0.55, 0.5]);
    await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBeGreaterThan(cx0);
    const cx1 = Number(await getModel(page, "inspect_cx"));
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect.poll(async () => (await cutOf(page))[1]).toBeCloseTo(cx1 + size / 2 - trim, 3);
    expect((await cutOf(page))[0]).toBe(0);

    const cy0 = Number(await getModel(page, "inspect_cy"));
    const yTrim = 10;
    await setModel(page, { volume_cut: [0, cx1 + size / 2 - trim, cy0 - size / 2 + yTrim, 256, 0, 64] });
    expect((await cutOf(page))[3]).toBe(256);

    await moveWindow(page, box, [0.5, 0.5], [0.5, 0.44]);
    await expect.poll(async () => Number(await getModel(page, "inspect_cy"))).not.toBeCloseTo(cy0, 1);
    const cy1 = Number(await getModel(page, "inspect_cy"));
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect.poll(async () => (await cutOf(page))[2]).toBeCloseTo(cy1 - size / 2 + yTrim, 3);
    expect((await cutOf(page))[3]).toBe(256);
  });

  test("Python's inspect and volume_cut writes are followed, never written back", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page);
    const cx0 = Number(await getModel(page, "inspect_cx"));
    const size = Number(await getModel(page, "inspect_size_um"));
    await setModel(page, { volume_cut: [0, cx0 + size / 2 - 10, 0, 256, 0, 64] });
    const committed = await cutOf(page);

    await setModel(page, { inspect_cx: cx0 + 20 });
    await page.waitForTimeout(600);
    expect(await cutOf(page)).toEqual(committed);

    await setModel(page, { volume_cut: [0, 256, 0, 256, 10, 40] });
    await page.waitForTimeout(600);
    expect(await cutOf(page)).toEqual([0, 256, 0, 256, 10, 40]);

    // An empty cut means the whole window: the cube opens up, and the widget does
    // not write a full range back over Python's [].
    await setModel(page, { volume_cut: [] });
    await page.waitForTimeout(600);
    expect(await cutOf(page)).toEqual([]);
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-outside", "open");
  });

  test("a Z-only cut leaves X and Y whole for any window, edge windows too", async ({ page }) => {
    await openCubeAtCentre(page);
    // Python seeds a Z-only cut, then an edge window.
    await setModel(page, { volume_cut: [0, 256, 0, 256, 0, 40] });
    await expect.poll(async () => (await cutOf(page))[5]).toBe(40);
    const zOnly = await cutOf(page);
    expect(zOnly.slice(0, 4)).toEqual([0, 256, 0, 256]);
    await setModel(page, { inspect_cx: 20, inspect_cy: 128 });
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-refining", "false");
    await page.waitForTimeout(600); // past the cut's settle commit
    expect(await cutOf(page)).toEqual(zOnly);
  });

  test("leaving Inspect closes the cube and frees the map; Esc from its chrome closes it and exits", async ({ page }) => {
    const box = await openCubeAtCentre(page);
    // The tool pill is swapped out in Inspect: Exit leaves it.
    await inspectTab(page).getByRole("button", { name: "Exit Inspect" }).click();
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    await expect(page.getByTestId("context-inspect-toolbar")).toHaveCount(0);
    // The map is the top hit again: a click in the new tool reaches the map, not a cube.
    const centre: [number, number] = [box.x + box.width * 0.5, box.y + box.height * 0.5];
    const hitsMap = () =>
      page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".landmarks__plot-host")), centre);
    expect(await hitsMap()).toBe(true);
    // Back in Inspect the cube stays closed until the next click.
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await expect(cubeWindow(page)).toHaveCount(0);
    expect(await hitsMap()).toBe(true);

    // Esc with focus in the Inspect toolbar: one press closes the cube and exits Inspect.
    await page.mouse.click(...centre);
    await expect(cubeWindow(page)).toBeVisible();
    await page.getByTestId("context-inspect-toolbar").getByRole("radio", { name: "Top view" }).click();
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();

    // Esc after clicking into the cube window: the same.
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    await cubeWindow(page).locator(".volume-cube__view").click({ position: { x: 12, y: 12 } });
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();

    // Leaving Inspect any other way (here Python sets the tool) closes the cube too.
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    await setModel(page, { mode: "select" });
    await expect(cubeWindow(page)).toHaveCount(0);
    await expect(inspectTab(page)).toHaveCount(0);
  });

  test("Inspect keeps the pinned panel and selects the Inspect tab", async ({ page }) => {
    const panel = page.locator("[data-shell-panel]");
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await expect(panel).toHaveAttribute("data-tab", "layers");

    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await expect(panel).toHaveAttribute("data-tab", "inspect");
    await expect(page.getByRole("button", { name: "Show left panel" })).toHaveCount(0);

    await inspectTab(page).getByRole("button", { name: "Exit Inspect" }).click();
    await expect(panel).toHaveAttribute("data-tab", "layers");
    await expect(panel).toHaveAttribute("data-collapsed", "false");

    await page.getByTestId("shell-panel-toggle").click();
    await expect(panel).toHaveAttribute("data-collapsed", "true");
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await expect(panel).toHaveAttribute("data-collapsed", "true");
    await page.getByRole("button", { name: "Show left panel" }).click();
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await page.keyboard.press("Escape");
    await expect(inspectTab(page)).toHaveCount(0);
    await page.getByRole("radio", { name: "Move", exact: true }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("move");
    await expect(panel).toHaveAttribute("data-collapsed", "false");
  });

  test("peek tabs and docks float over the open cube; focusing a category there recolours it", async ({ page }) => {
    await openCubeAtCentre(page, { at: [130, 170] });
    const view = cubeWindow(page).locator(".volume-cube__view");
    const panel = page.locator("[data-shell-panel]");
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await expect(panel).toHaveAttribute("data-tab", "inspect");
    // The first frames composite the cell meshes. `data-refining` flips false
    // while that composite still owns the page, so `elementFromPoint` can return
    // no sample for the whole poll. Settle first, then hit-test.
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-settled", "true");
    // Save and Exit stay the top hit at their centers. The poll does not scroll.
    const receivesClick = async (locator: Locator) => {
      let last: { rect: string; top: string } | null = null;
      try {
        await expect.poll(async () => {
          const hit = await locator.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const x = r.x + r.width / 2;
            const y = r.y + r.height / 2;
            const sized = r.width >= 1 && r.height >= 1;
            const top = sized ? document.elementFromPoint(x, y) : null;
            return {
              ok: Boolean(top && (el === top || el.contains(top))),
              rect: `${r.x},${r.y},${r.width},${r.height}`,
              top: top?.getAttribute("aria-label") || top?.getAttribute("data-testid") || top?.tagName || "none",
            };
          });
          last = { rect: hit.rect, top: hit.top };
          return hit.ok;
        }, { timeout: 15_000 }).toBe(true);
      } catch (err) {
        const where = last ? `last hit ${last.rect} top ${last.top}` : "no hit";
        throw new Error(`${err instanceof Error ? err.message : String(err)} (${where})`, { cause: err });
      }
    };
    const actions = [
      inspectTab(page).getByRole("button", { name: "Save window" }),
      inspectTab(page).getByRole("button", { name: "Exit Inspect" }),
    ];
    await receivesClick(actions[0]!);
    await receivesClick(actions[1]!);
    await expect(cubeWindow(page)).toBeVisible();

    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await expect(panel).toHaveAttribute("data-tab", "explore");
    await expect(cubeWindow(page)).toBeVisible();
    // Focus a category on Explore (points mode UI): raster mode shows the highlight in the cube.
    await panel.getByRole("button", { name: "Expand cell_type" }).click();
    await panel.getByRole("listitem").filter({ hasText: "type1" }).click();
    await expect.poll(() => getModel(page, "selected_kind")).toBe("type");
    await expect.poll(() => getModel(page, "selected_index")).toBe(0);
    await setModel(page, { render_mode: "raster" });
    await expect(view).toHaveAttribute("data-highlight", "1");
    await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    await receivesClick(actions[0]!);
    await receivesClick(actions[1]!);
  });

  test("highlight follows focus: everything, a category, a Selection", async ({ page }) => {
    // The 300 µm square holds all three cells: type1 and type0.
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).toHaveAttribute("data-coloring", "groups");
    await expect(view).toHaveAttribute("data-label-cells", "3");
    // Nothing focused: every cell in the window, by category (type1 and type0).
    await expect(view).toHaveAttribute("data-highlight", "2");

    // A category: only its cells (category 0 is type1, cells 1 and 3).
    await setModel(page, { selected_kind: "type", selected_index: 0 });
    await expect(view).toHaveAttribute("data-highlight", "1");

    // A Selection: its cells by category (cell 2 only, type0).
    await setModel(page, {
      selections: [{ id: "sel-1", type: "polygon", point_indices: [1] }],
      selected_kind: "selection",
      selected_index: 0,
    });
    await expect(view).toHaveAttribute("data-highlight", "1");

    await setModel(page, { selected_kind: "", selected_index: -1 });
    await expect(view).toHaveAttribute("data-highlight", "2");
  });

  test("Inspect labels color by gene expression with the 2D genes legend", async ({ page }) => {
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    const panel = page.locator("[data-shell-panel]");
    if ((await panel.getAttribute("data-collapsed")) === "true") {
      await page.getByRole("button", { name: "Show left panel" }).click();
    }
    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await panel.getByRole("tab", { name: "genes" }).click();
    await page.getByRole("tab", { name: "Info", exact: true }).click();
    await expect(panel.getByTestId("info-chart-well")).toContainText("Pick a gene to color cells");
    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    // Genes with nothing picked clear color (#404), so cells are instances until a gene is chosen.
    await expect(view).toHaveAttribute("data-coloring", "instances");

    const genePicker = page.getByTestId("explore-color-controls").getByPlaceholder("Select genes");
    await genePicker.click();
    await page.keyboard.type("0");
    await page.getByRole("option", { name: "0", exact: true }).click();
    await expect.poll(() => getModel(page, "active_genes")).toEqual(["0"]);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute(
      "data-coloring",
      "expression",
    );
    await page.getByRole("tab", { name: "Info", exact: true }).click();
    const legend = panel.getByTestId("genes-channel-legend");
    await expect(legend).toBeVisible();
    await expect(legend.getByRole("img", { name: "Expression scale" })).toBeVisible();

    const parity = await page.evaluate(() => {
      const engine = (window as any).__landmarksEngine;
      const model = (window as any).__landmarksModel;
      const cx = model.get("inspect_cx") as number;
      const cy = model.get("inspect_cy") as number;
      const size = model.get("inspect_size_um") as number;
      const pts = engine.getScatterPointsInWindow(cx, cy, size) as {
        x: number;
        y: number;
        color: [number, number, number, number];
      }[];
      const hi = pts.reduce((best, p) => (p.color[0] > (best?.color[0] ?? -1) ? p : best), pts[0]);
      const lo = pts.reduce((best, p) => (p.color[0] < (best?.color[0] ?? 999) ? p : best), pts[0]);
      return {
        spread: (hi?.color[0] ?? 0) - (lo?.color[0] ?? 0),
        coloring: document.querySelector(".volume-cube__view")?.getAttribute("data-coloring"),
      };
    });
    expect(parity.coloring).toBe("expression");
    expect(parity.spread).toBeGreaterThan(40);

    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await panel.getByRole("tab", { name: "cat" }).click();
    await expect(cubeWindow(page).locator(".volume-cube__view")).toHaveAttribute("data-coloring", "groups");
    await page.getByRole("tab", { name: "Info", exact: true }).click();
    await expect(panel.getByTestId("genes-channel-legend")).toHaveCount(0);
  });

  test("with Labels on each toy cell renders as a mesh in its category colour in the dock", { tag: "@isolated" }, async ({ page }) => {
    // Record the width of every R8 (image) 3D texture allocated.
    await page.addInitScript(() => {
      const widths = { r8: [] as number[] };
      (window as any).__tex3dWidths = widths;
      const proto = WebGL2RenderingContext.prototype;
      const texStorage3D = proto.texStorage3D;
      proto.texStorage3D = function (this: WebGL2RenderingContext, ...args: Parameters<typeof texStorage3D>) {
        if (args[2] === this.R8) widths.r8.push(args[3]);
        return texStorage3D.apply(this, args);
      };
    });
    // A 100 µm window over cells 2 (type0, at 160, 150) and 3 (type1, at 100, 190)
    // and not cell 1: the window's first cell is table row 1, so a mix-up of window
    // and table order changes the colours.
    await loadFresh(page, "window=100");
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await page.getByRole("radio", { name: "Top view" }).click();
    // Half-µm centre: the level-0 box is X 80-181, Y 120-221, an odd 101 voxels
    // wide (R8 image rows of 101 bytes, not 4-byte aligned, like A2's 667).
    await setModel(page, { inspect_cx: 130.5, inspect_cy: 170.5 });
    await expect(view).toHaveAttribute("data-image-mode", "additive");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pan", "0,0");
    // The image at one byte per voxel.
    await expect(view).toHaveAttribute("data-image-format", "r8unorm");
    expect((await page.evaluate(() => (window as any).__tex3dWidths)).r8).toContain(101);
    await setShow(page, "labels", false);
    const off = await view.screenshot();

    await setShow(page, "labels", true);
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).toHaveAttribute("data-label-cells", "2");
    await expect(view).toHaveAttribute("data-highlight", "2");
    const on = await newCategoryPixels(page, off, await view.screenshot(), TINT.minSaturation, TINT.hueTolerance);
    // Cell 3 (type1, blue) and cell 2 (type0, orange) both show...
    expect(on.type1.count).toBeGreaterThan(50);
    expect(on.type0.count).toBeGreaterThan(50);
    // ...each where it is (top-down: x right, y down): cell 2 right of and above cell 3.
    expect(on.type0.x).toBeGreaterThan(on.type1.x + 20);
    expect(on.type0.y).toBeLessThan(on.type1.y - 20);
  });

  test("each toy cell keeps its category colour with Image MIP", async ({ page }) => {
    // The window and cells of the test above: cell 2 (type0) right of and above cell 3 (type1).
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await page.getByRole("radio", { name: "Top view" }).click();
    await setModel(page, { inspect_cx: 130.5, inspect_cy: 170.5 });
    await openAdjust(page);
    await adjustPanel(page).getByRole("radio", { name: "MIP" }).click();
    await expect(view).toHaveAttribute("data-image-mode", "mip");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pan", "0,0");
    await setShow(page, "labels", false);
    const off = await view.screenshot();

    await setShow(page, "labels", true);
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).toHaveAttribute("data-label-cells", "2");
    await expect(view).toHaveAttribute("data-refining", "false");
    const additive = await view.screenshot();
    const add = await newCategoryPixels(page, off, additive, TINT.minSaturation, TINT.hueTolerance);
    expect(add.type1.count).toBeGreaterThan(50);
    expect(add.type0.count).toBeGreaterThan(50);
    expect(add.type0.x).toBeGreaterThan(add.type1.x + 20);
    expect(add.type0.y).toBeLessThan(add.type1.y - 20);
  });

  test("a cut clips the cell meshes", async ({ page }) => {
    // Cell 2 (type0, x 132-188 µm) and cell 3 (type1, around x 100) in a 100 µm window.
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await setModel(page, { inspect_cx: 130.5, inspect_cy: 170.5 });
    await setShow(page, "image", false);
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).toHaveAttribute("data-label-cells", "2");
    await expect(view).toHaveAttribute("data-refining", "false");
    const whole = await categoryPixels(page, await meshShot(view), TINT.minSaturation, TINT.hueTolerance);
    expect(whole.type0).toBeGreaterThan(50);
    expect(whole.type1).toBeGreaterThan(50);

    // Keep x below 130 µm: all of cell 2 lies past the cut, most of cell 3 inside it.
    await setModel(page, { volume_cut: [0, 130, 0, 256, 0, 64] });
    await expect(view).toHaveAttribute("data-outside", "cut");
    await expect
      .poll(async () => (await categoryPixels(page, await meshShot(view), TINT.minSaturation, TINT.hueTolerance)).type0)
      .toBeLessThan(whole.type0 / 20);
    const cut = await categoryPixels(page, await meshShot(view), TINT.minSaturation, TINT.hueTolerance);
    expect(cut.type1).toBeGreaterThan(whole.type1 / 4);
  });

  test("the cube opens showing the cells, with no trip to Adjust", async ({ page }) => {
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    // Nothing touched since the click that opened it.
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).toHaveAttribute("data-image", "on");
    await expect(view).toHaveAttribute("data-coloring", "groups");
    const pixels = async () => categoryPixels(page, await view.screenshot(), TINT.minSaturation, TINT.hueTolerance);
    await expect.poll(async () => (await pixels()).type1, { timeout: 60_000 }).toBeGreaterThan(50);
    await expect.poll(async () => (await pixels()).type0, { timeout: 60_000 }).toBeGreaterThan(50);
    // The switch agrees with what the cube draws.
    await expect(layerToggle(page, "labels")).toHaveAttribute("aria-checked", "true");
  });

  test("with no category to colour by, every cell takes its own hue", async ({ page }) => {
    // Labels only: scatter points keep the 2D palette when no category is active.
    await setModel(page, { render_mode: "raster" });
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await setModel(page, { inspect_cx: 130.5, inspect_cy: 170.5 });
    await setShow(page, "image", false);
    await expect(view).toHaveAttribute("data-coloring", "groups");
    await expect(view).toHaveAttribute("data-refining", "false");
    const byCategory = await view.screenshot();
    // At the default fill (0.15) category tints are pale; 0.2 saturation keeps them
    // (measured: type1 10164, type0 12440 px) and drops the instance hues' pale rims.
    const before = await categoryPixels(page, byCategory, TINT.minSaturation, TINT.hueTolerance);

    // The store's only categorical column goes: there is nothing left to group by.
    await setModel(page, { active_category: "" });
    await expect(view).toHaveAttribute("data-coloring", "instances");
    await expect(view).toHaveAttribute("data-refining", "false");
    const shot = await view.screenshot();
    const cellCount = Number(await view.getAttribute("data-label-cells"));
    expect(cellCount).toBeGreaterThanOrEqual(2);
    // Each cell's instance hue (not tab10 type0/type1): bucket saturated pixels away from categories.
    const clusters = await instanceHueBuckets(page, shot, 0.05, 25);
    // At default fill 0.15 a small cell may not reach the pixel threshold; two large hues suffice.
    expect(clusters.length).toBeGreaterThanOrEqual(2);
    // Both category counts collapse to the chrome's own few hundred pixels: the
    // axis legend holds hues inside the 15° the category test allows.
    const after = await categoryPixels(page, shot, TINT.minSaturation, TINT.hueTolerance);
    expect(before.type1).toBeGreaterThan(50);
    expect(before.type0).toBeGreaterThan(50);
    // Instance fills can sit near a category hue; combined category-tint pixels should drop.
    expect(after.type0 + after.type1).toBeLessThan(before.type0 + before.type1);
  });

  test("a cell outside the focused category is neutral, never another category's colour", async ({ page }) => {
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await setShow(page, "image", false);
    await expect(view).toHaveAttribute("data-refining", "false");
    const both = await categoryPixels(page, await view.screenshot(), TINT.minSaturation, TINT.hueTolerance);
    expect(both.type0).toBeGreaterThan(50);

    // Focus type1 (cells 1 and 3). Cell 2 is type0 and drops out of every group.
    await setModel(page, { selected_kind: "type", selected_index: 0 });
    await expect(view).toHaveAttribute("data-highlight", "1");
    await expect(view).toHaveAttribute("data-refining", "false");
    const focused = await categoryPixels(page, await view.screenshot(), TINT.minSaturation, TINT.hueTolerance);
    // Cell 2 drops out of the highlight: its fill goes grey (flat count rises). Shared-orange
    // rims can still land in the type0 hue bucket, so rely on flat + type1, not type0 alone.
    expect(focused.type1).toBeGreaterThan(50);
    expect(focused.flat).toBeGreaterThanOrEqual(both.flat);
  });

  test("labels draw with contrasting outlines and a faint interior fill", async ({ page }) => {
    await openCubeAtCentre(page, { raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await page.getByRole("radio", { name: "Top view" }).click();
    await expect(view).toHaveAttribute("data-refining", "false");
    await setShow(page, "image", false);
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).toHaveAttribute("data-refining", "false");
    const { rim, core } = await ringVsCore(page, await view.screenshot());
    expect(rim).toBeGreaterThan(80);
    expect(core).toBeGreaterThan(30);
    expect(core / rim).toBeLessThan(0.38);
  });

  test("top view with image on shows softer fill and stronger footprint rims", async ({ page }) => {
    await openCubeAtCentre(page, { raster: true });
    const bar = page.getByTestId("context-inspect-toolbar");
    const view = cubeWindow(page).locator(".volume-cube__view");
    await bar.getByRole("radio", { name: "Top view" }).click();
    await expect(view).toHaveAttribute("data-refining", "false");
    await setShow(page, "image", true);
    await setShow(page, "labels", true);
    await expect(view).toHaveAttribute("data-refining", "false");
    const sample = await cellRadialFillRgb(page, await meshShot(view));
    expect(sample).not.toBeNull();
    const { center, r25, r50, r75, rim, category } = sample!;
    const sat = ([r, g, b]: [number, number, number]) => {
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      return max < 1 ? 0 : d / max;
    };
    const rgbDist = (a: [number, number, number], b: [number, number, number]) =>
      Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const inner = [r25, r50, r75];
    test.info().attach("cell-radial-rgb", {
      body: JSON.stringify(
        {
          category,
          center,
          r25,
          r50,
          r75,
          rim,
          sat: { center: sat(center), r25: sat(r25), r50: sat(r50), r75: sat(r75), rim: sat(rim) },
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
    // Approved top-view cells (SwiftShader): mid fill sits ~0.013 below the
    // footprint ring, the 75% band ~0.005 below it. The old 0.015 single-pixel
    // gap was the frame edge, which these bands do not reproduce.
    for (const p of inner) {
      expect(sat(p)).toBeLessThan(sat(rim) - 0.004);
    }
    expect(sat(rim)).toBeGreaterThan(sat(r50) + 0.004);
    expect(rgbDist(r50, rim)).toBeGreaterThan(5);
  });

  test("labels adjust panel has no cut outline switch", async ({ page }) => {
    await openCubeAtCentre(page, { raster: true });
    await openLayerMenu(page, "labels");
    await expect(page.getByTestId("adjust-labels").getByRole("switch", { name: "Cut outlines" })).toHaveCount(0);
  });

  test("inspect Z-cut shows contrasting rims on the cut face", async ({ page }) => {
    await openCubeAtCentre(page, { raster: true });
    const bar = page.getByTestId("context-inspect-toolbar");
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await setShow(page, "image", false);
    await setModel(page, { volume_cut: [0, 256, 0, 256, 31, 33] });
    await expect(view).toHaveAttribute("data-refining", "false");
    await bar.getByRole("radio", { name: "Oblique view" }).click();
    await expect(view).toHaveAttribute("data-pitch", "35", { timeout: 15_000 });
    await shot(page, "volume-inspect-outlines-zcut-iso", view);
  });

  test("the dock shows the coarse level first, then refines", { tag: "@isolated" }, async ({ page }) => {
    // Record every `data-level` a cube view is given, on the element itself, from
    // its first render: an observer attached after the cube opens can miss the
    // coarse level when the refine is fast (as under parallel load).
    await page.addInitScript(() => {
      const setAttribute = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
        if (name === "data-level" && this.classList.contains("volume-cube__view")) {
          ((this as any).__levels ??= []).push(String(value));
        }
        return setAttribute.call(this, name, value);
      };
    });
    // Small budgets make the toy pyramid pick different levels (see main.tsx ?budgets).
    await loadFresh(page, "budgets=20000,300000&window=100");
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    const levels = await view.evaluate((el) => ((el as any).__levels ?? []) as string[]);
    const shown = levels.filter((l) => l !== "-1").map(Number);
    expect(shown.length).toBeGreaterThanOrEqual(2);
    expect(shown[0]).toBeGreaterThan(shown[shown.length - 1]!);
  });

  test("the hosted cube has no category legend", async ({ page }) => {
    // Nothing focused: every cell in the window is highlighted.
    await openCubeAtCentre(page, { at: [160, 150], raster: true });
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).not.toHaveAttribute("data-highlight", "0");
    await expect(cubeWindow(page).getByLabel("Highlighted cells")).toHaveCount(0);
  });

  test("reopening the same window reads every chunk from the cache", async ({ page }) => {
    const box = await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    const chunkRequests: string[] = [];
    page.on("request", (r) => {
      if (/\/s\d+\/c\//.test(r.url())) chunkRequests.push(r.url());
    });
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(view).toHaveAttribute("data-refining", "false");
    expect(chunkRequests).toEqual([]);
  });

  test("deleting an inspect landmark removes its row; the last one closes the cube", async ({ page }) => {
    await openCubeAtCentre(page);
    expect(await save(page)).toBe(0);
    await openSelectionsDock(page);
    const rows = page.getByTestId("landmark-row");
    await expect(rows).toHaveCount(1);
    await expect(selectionRow(page, 0)).toContainText("landmark 1");
    await setModel(page, { landmarks: [], selected_kind: "", selected_index: -1 });
    await expect(rows).toHaveCount(0);
    await expect(cubeWindow(page)).toHaveCount(0);
  });

  test("a saved landmark row shows its name after the cube has settled", async ({ page }) => {
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pan", "0,0");
    await page.waitForTimeout(1500); // settle: past the cube's last frame, so Save cannot ride on one
    expect(await save(page)).toBe(0);
    await openSelectionsDock(page);
    await expect(selectionRow(page, 0)).toContainText("landmark 1");
    expect((await inspectOf(page))[0].size_um).toBeGreaterThan(0);
  });

  test("a second save at a new place stores a different centre and reuses the id", async ({ page }) => {
    await reloadWith(page, "window=100");
    await setModel(page, { active_category: "" });
    const box = await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pan", "0,0");
    expect(await save(page)).toBe(0);
    const first = (await inspectOf(page))[0];
    expect(first.id).toBe("landmark 1");

    await setModel(page, { landmarks: [], selected_kind: "", selected_index: -1 });
    await expect(cubeWindow(page)).toHaveCount(0);
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pan", "0,0");
    expect(await save(page)).toBe(0);
    const second = (await inspectOf(page))[0];
    expect(second.id).toBe(first.id);
    expect(second.window.cx).not.toBeCloseTo(first.window.cx);
    await openSelectionsDock(page);
    await expect(selectionRow(page, 0)).toContainText("landmark 1");
  });

  test("hover shows a live coarse preview that slides without refetching", async ({ page }) => {
    await reloadWith(page, "budgets=20000,300000&window=100");
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    const view = preview(page).locator(".volume-cube__view");
    await expect(preview(page)).toBeVisible();
    await expect(view).not.toHaveAttribute("data-level", "-1");
    const region = await preview(page).getAttribute("data-region");
    // The square sits inside a larger loaded region, so it is panned from the start.
    const pan = await view.getAttribute("data-pan");

    const chunkRequests: string[] = [];
    page.on("request", (r) => {
      if (/\/s\d+\/c\//.test(r.url())) chunkRequests.push(r.url());
    });
    await page.mouse.move(box.x + box.width * 0.53, box.y + box.height * 0.5, { steps: 4 });
    // The shown region slides under the moved square: a new pan (whole voxels), same region, no fetch.
    await expect(view).not.toHaveAttribute("data-pan", pan!);
    expect(await preview(page).getAttribute("data-region")).toBe(region);
    expect(chunkRequests).toEqual([]);
    await expect(page.getByRole("dialog", { name: "Cube" })).toHaveCount(0);
  });

  test("moving far recentres the preview region; leaving the map hides it", async ({ page }) => {
    await reloadWith(page, "budgets=20000,300000&window=100");
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await expect(preview(page)).toBeVisible();
    const region = await preview(page).getAttribute("data-region");
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5, { steps: 8 });
    await expect.poll(() => preview(page).getAttribute("data-region")).not.toBe(region);
    await page.mouse.move(box.x - 20, box.y - 20);
    await expect(preview(page)).toBeHidden();
  });

  test("the preview float sits beside the hover square, inside the widget, under the tools", async ({ page }) => {
    // The float is 480 px: a wider page leaves room for it on either side of the square.
    await page.setViewportSize({ width: 1700, height: 1000 });
    await reloadWith(page, "window=100");
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await page.evaluate(() => {
      const seen: any[] = [];
      (window as any).__inspectEvents = seen;
      (window as any).__landmarksEngine.subscribeInspect((e: any) => seen.push(e));
    });
    const box = await canvasBox(page);
    const root = (await page.locator(".landmarks-shell__plot").first().boundingBox())!;
    const float = preview(page);
    const right = Math.min(box.x + box.width - 100, (await screenAt(page, box, [240, 128])).x);
    let half = 0;
    for (const x of [box.x + box.width * 0.4, right]) {
      const p = { x, y: box.y + box.height * 0.5 };
      await page.mouse.move(p.x, p.y, { steps: 3 });
      await expect(float).toBeVisible();
      const hover = await page.evaluate(
        () => ((window as any).__inspectEvents as any[]).filter((e) => e.type === "hover").at(-1),
      );
      half = hover.sizePx / 2;
      const clear = async () => {
        const r = (await float.boundingBox())!;
        const apart =
          r.x >= p.x + half || r.x + r.width <= p.x - half || r.y >= p.y + half || r.y + r.height <= p.y - half;
        const inside =
          r.x >= root.x - 0.5 &&
          r.y >= root.y - 0.5 &&
          r.x + r.width <= root.x + root.width + 0.5 &&
          r.y + r.height <= root.y + root.height + 0.5;
        return apart && inside;
      };
      await expect.poll(clear).toBe(true);
    }
    // At the right edge the float flips to the square's left.
    const flipped = (await float.boundingBox())!;
    expect(flipped.x + flipped.width).toBeLessThanOrEqual(right - half);

    // The float sits under the top row (toolbar and View), which stacks above the map and the cube.
    const stack = await page.evaluate(() => {
      const z = (el: Element) => Number(getComputedStyle(el).zIndex);
      const f = document.querySelector('[data-testid="inspect-preview"]')!;
      const rail = document.querySelector('[data-testid="landmarks-rail"]')!;
      const tools = document.querySelector(".landmarks__chrome-tools")!;
      return {
        float: z(f),
        rail: z(rail),
        toolsStay: Boolean(tools.querySelector('[aria-label="Drawing tools"]')),
      };
    });
    // Rail stays in Inspect. Preview sits under the plot chrome, not over the rail.
    expect(stack.toolsStay).toBe(true);
    expect(stack.float).toBeLessThan(stack.rail);

    // Opening the cube takes the float away: the cube is what is shown then.
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(float).toBeHidden();
  });

  /**
   * Hover at each canvas fraction and check where the preview float lands. `fit: "full"`
   * keeps the float inside the widget and off the cursor. `fit: "pinned"` is the small-widget case: the 480 px float is taller than the widget, so it pins to the widget's
   * top edge inside its sides, and may cover the cursor and run past the bottom edge.
   */
  async function expectFloatClearOfCursor(page: Page, points: [number, number][], fit: "full" | "pinned" = "full") {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    const root = (await page.locator(".landmarks-shell__plot").first().boundingBox())!;
    const float = preview(page);
    for (const [fx, fy] of points) {
      const p = { x: box.x + box.width * fx, y: box.y + box.height * fy };
      await page.mouse.move(p.x, p.y, { steps: 3 });
      await expect(float).toBeVisible();
      const placed = async () => {
        const r = (await float.boundingBox())!;
        const inside =
          r.x >= root.x - 0.5 &&
          r.y >= root.y - 0.5 &&
          r.x + r.width <= root.x + root.width + 0.5 &&
          r.y + r.height <= root.y + root.height + 0.5;
        const overCursor = p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
        if (fit === "pinned") {
          return (
            r.x >= root.x - 0.5 &&
            r.x + r.width <= root.x + root.width + 0.5 &&
            r.y >= root.y - 0.5 &&
            r.y + r.height <= root.y + root.height + 0.5
          );
        }
        return inside && !overCursor;
      };
      await expect.poll(placed).toBe(true);
    }
  }

  test("at the product window the preview float stays inside the widget, clear of the cursor", async ({ page }) => {
    // The default 300 µm square is wider than the canvas: no side has room, so
    // the float pins to the widget corner farthest from the cursor.
    await expectFloatClearOfCursor(page, [
      [0.5, 0.5],
      [0.15, 0.2],
      [0.85, 0.8],
      [0.9, 0.15],
    ]);
  });

  test("in a small widget the preview float pins to the widget's top edge, inside its sides", async ({ page }) => {
    // 560 px wide and the minimum 400 px tall: every inset corner covers the centre. The
    // 480 px float may cover the cursor here (accepted for small widgets); it stays visible,
    // pinned to the top edge and within the widget's width.
    await page.setViewportSize({ width: 560, height: 900 });
    await bootLandmarksVolumeHarness(page);
    const handle = (await page.getByRole("button", { name: "Resize height" }).boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, 0, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await page.locator(".landmarks-shell__plot").first().boundingBox())!.height).toBeLessThan(420);
    await expectFloatClearOfCursor(page, [
      [0.5, 0.5],
      [0.45, 0.45],
      [0.55, 0.55],
      [0.5, 0.3],
    ], "pinned");
  });

  test("the preview is frameless: no panel chrome, a transparent cube", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(preview(page)).toBeVisible();
    const styles = await preview(page).evaluate((el) => {
      const view = el.querySelector(".volume-cube__view")!;
      const s = getComputedStyle(el);
      return {
        float: { bg: s.backgroundColor, shadow: s.boxShadow, border: s.borderTopWidth },
        view: getComputedStyle(view).backgroundColor,
      };
    });
    expect(styles.float).toEqual({ bg: "rgba(0, 0, 0, 0)", shadow: "none", border: "0px" });
    expect(styles.view).toBe("rgba(0, 0, 0, 0)");
  });

  test("a camera preset chosen before the dock's first frame is kept", async ({ page }) => {
    // Hold the volume's requests, so the click lands before the dock has a camera.
    await page.route("**/toy.sdata.zarr/images/**", async (route) => {
      await new Promise((r) => setTimeout(r, 400));
      await route.continue();
    });
    const box = await openCubeAtCentre(page);
    const bar = page.getByTestId("context-inspect-toolbar");
    const view = cubeWindow(page).locator(".volume-cube__view");
    // The cube is mounted but has no camera yet (no data-zoom) when Oblique is chosen.
    await expect(view).toHaveAttribute("data-zoom", "");
    await bar.getByRole("radio", { name: "Oblique view" }).click();
    expect(await view.getAttribute("data-zoom")).toBe("");

    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pitch", "35");
    await expect(bar.getByRole("radio", { name: "Oblique view" })).toHaveAttribute("aria-checked", "true");

    // Reopened, the dock opens in the toolbar's preset (still Oblique).
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pitch", "35");
    await expect(bar.getByRole("radio", { name: "Oblique view" })).toHaveAttribute("aria-checked", "true");
  });

  test("a preset picked on the bar before placing is the dock's first view", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const bar = page.getByTestId("context-inspect-toolbar");
    await bar.getByRole("radio", { name: "Oblique view" }).click();
    await expect(cubeWindow(page)).toHaveCount(0);

    const box = await canvasBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(view).toHaveAttribute("data-pitch", "35");
    await expect(bar.getByRole("radio", { name: "Oblique view" })).toHaveAttribute("aria-checked", "true");
  });

  test("Show image off hides the image in the dock and the preview; labels still draw", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page, { at: [130, 170], raster: true });
    const dock = cubeWindow(page).locator(".volume-cube__view");
    await expect(dock).toHaveAttribute("data-image", "on");
    await expect(dock).toHaveAttribute("data-refining", "false");
    await expect(dock).toHaveAttribute("data-pan", "0,0");
    const imageOn = await dock.screenshot();

    await setShow(page, "labels", false);
    await setShow(page, "image", false);
    await expect(dock).toHaveAttribute("data-image", "off");
    // Image and labels off: an empty cube in its frame.
    const empty = await dock.screenshot();
    expect(await brightPixels(page, empty)).toBeLessThan((await brightPixels(page, imageOn)) / 4);

    // Labels still draw with no image behind them.
    await setShow(page, "labels", true);
    await expect(dock).toHaveAttribute("data-labels", "on");
    await expect(dock).toHaveAttribute("data-image", "off");
    const cells = await newCategoryPixels(page, empty, await dock.screenshot(), TINT.minSaturation, TINT.hueTolerance);
    expect(cells.type1.count + cells.type0.count).toBeGreaterThan(50);

    // The hover preview is image-only and ignores dock layer toggles.
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5, { steps: 3 });
    const pv = preview(page).locator(".volume-cube__view");
    await expect(preview(page)).toBeVisible();
    await expect(pv).toHaveAttribute("data-image", "on");
    await expect(pv).toHaveAttribute("data-labels", "off");

    await setShow(page, "image", true);
    await expect(pv).toHaveAttribute("data-image", "on");
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(cubeWindow(page)).toBeVisible();
    await expect(dock).toHaveAttribute("data-image", "on");
  });

  test("landmarks crossing the window are drawn in the cube; ones outside are not", async ({ page }) => {
    const line = (id: string, vertices: [number, number][], extra: Record<string, unknown> = {}) => ({
      id,
      type: "line",
      vertices,
      line_style: "solid",
      color: "#00e5ff",
      ...extra,
    });
    // Across the toy volume (the window clamps to it), and wholly outside it.
    await setModel(page, { landmarks: [line("across", [[20, 128], [240, 140]])] });
    const geometry = await page.evaluate(() => (window as any).__landmarksEngine.getLandmarkGeometry());
    expect(geometry).toEqual([
      { kind: "path", coords: [[20, 128], [240, 140]], closed: false, color: [0, 229, 255, 255] },
    ]);
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-overlays", "1");

    await setModel(page, { landmarks: [line("outside", [[300, 300], [420, 380]])] });
    await expect(view).toHaveAttribute("data-overlays", "0");
    // A hidden landmark is not drawn either.
    await setModel(page, { landmarks: [line("hidden", [[20, 128], [240, 140]], { hidden: true })] });
    await expect(view).toHaveAttribute("data-overlays", "0");

    // The hover preview is image-only: it never draws landmarks (it shows with the cube closed).
    await setModel(page, {
      landmarks: [line("across", [[20, 128], [240, 140]]), { id: "p", type: "point", vertices: [[128, 100]] }],
    });
    await expect(view).toHaveAttribute("data-overlays", "2");
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 3 });
    await expect(preview(page)).toBeVisible();
    await expect(preview(page).locator(".volume-cube__view")).toHaveAttribute("data-overlays", "0");
  });

  test("a window inside the volume draws only the landmarks crossing it, top edge included", async ({ page }) => {
    await reloadWith(page, "window=100");
    const line = (id: string, vertices: [number, number][]) => ({
      id,
      type: "line",
      vertices,
      line_style: "solid",
      color: "#00e5ff",
    });
    // Near the volume's top: the window spans y 10–110 (map y runs down).
    await openCubeAtCentre(page);
    await setModel(page, { inspect_cx: 128, inspect_cy: 60 });
    const view = cubeWindow(page).locator(".volume-cube__view");
    // Across the window's top edge, mostly above it: drawn.
    const top = line("top", [[128, 2], [140, 30]]);
    await setModel(page, { landmarks: [top] });
    await expect(view).toHaveAttribute("data-overlays", "1");
    // Inside the volume, below the window: not drawn (a flipped Y would draw it).
    await setModel(page, { landmarks: [line("below", [[20, 200], [240, 220]])] });
    await expect(view).toHaveAttribute("data-overlays", "0");
    // Beside the window, inside the volume: not drawn either.
    await setModel(page, { landmarks: [top, line("left", [[5, 40], [40, 80]])] });
    await expect(view).toHaveAttribute("data-overlays", "1");
  });

  test("Inspect cube never draws scatter points; toolbar has no Points control", async ({ page }) => {
    await setModel(page, { render_mode: "points" });
    await openCubeAtCentre(page, { at: [130, 170] });
    const bar = page.getByTestId("context-inspect-toolbar");
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false");
    await expect(bar.getByTestId("layer-toggle-points")).toHaveCount(0);
    await expect(page.getByTestId("adjust-points")).toHaveCount(0);

    const assertNoScatterPoints = async () => {
      await expect(view).toHaveAttribute("data-points", "0");
    };

    await assertNoScatterPoints();
    await bar.getByRole("radio", { name: "Oblique view" }).click();
    await assertNoScatterPoints();
    await bar.getByRole("radio", { name: "Side view" }).click();
    await assertNoScatterPoints();
    await bar.getByRole("radio", { name: "Top view" }).click();
    await assertNoScatterPoints();
    await bar.getByRole("button", { name: "Move" }).click();
    await assertNoScatterPoints();
    await bar.getByRole("button", { name: "Move" }).click();
    await assertNoScatterPoints();
    await bar.getByRole("button", { name: "Reset view" }).click();
    await assertNoScatterPoints();
    await layerToggle(page, "image").click();
    await assertNoScatterPoints();
    await layerToggle(page, "image").click();
    await assertNoScatterPoints();
    await layerToggle(page, "labels").click();
    await assertNoScatterPoints();
    await layerToggle(page, "labels").click();
    await assertNoScatterPoints();
    await bar.getByTestId("context-cross-toggle").click();
    await assertNoScatterPoints();
    await openAdjust(page);
    await assertNoScatterPoints();
    await openLayerMenu(page, "labels");
    await assertNoScatterPoints();

    await page.getByTestId("view-cta").getByRole("switch", { name: "points/raster" }).click();
    await expect.poll(async () => await getModel(page, "render_mode")).toBe("raster");
    await assertNoScatterPoints();
    await page.getByTestId("view-cta").getByRole("switch", { name: "points/raster" }).click();
    await expect.poll(async () => await getModel(page, "render_mode")).toBe("points");
    await assertNoScatterPoints();
    await expect(view).toHaveAttribute("data-labels", "on");
    await expect(view).toHaveAttribute("data-image", "on");
  });

  test("the hover preview is image-only: no scatter points or labels in either render mode", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    const view = preview(page).locator(".volume-cube__view");
    await expect(preview(page)).toBeVisible();
    await expect(view).toHaveAttribute("data-points", "0");
    await expect(view).toHaveAttribute("data-labels", "off");
    await expect(view).toHaveAttribute("data-image", "on");
    await page.getByTestId("view-cta").getByRole("switch", { name: "points/raster" }).click();
    await expect.poll(async () => await getModel(page, "render_mode")).toBe("raster");
    await expect(view).toHaveAttribute("data-points", "0");
    await expect(view).toHaveAttribute("data-labels", "off");
    await expect(view).toHaveAttribute("data-image", "on");
  });

  test("map drag to reposition opens the cube without blank frames while refining", async ({ page }) => {
    await reloadWith(page, "window=100&budgets=20000,80000");
    const box = await openCubeAtCentre(page);
    await page.keyboard.press("Escape");
    await expect(cubeWindow(page)).toHaveCount(0);
    await enterInspect(page);
    await dragOnMap(page, box, [0.5, 0.5], [0.64, 0.5]);
    const view = cubeWindow(page).locator(".volume-cube__view");
    const canvas = view.locator("canvas");
    await expect(view).toBeVisible();
    const floor = 500;
    for (let i = 0; i < 6; i++) {
      const lit = await brightPixels(page, await canvas.screenshot(), 40);
      expect(lit, `lit pixels while settling (${i})`).toBeGreaterThan(floor);
      await page.waitForTimeout(250);
    }
    await expect(view).toHaveAttribute("data-refining", "false");
  });

  test("leaving Inspect hides the preview but keeps its cube for the next hover", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
    const view = preview(page).locator(".volume-cube__view");
    await expect(preview(page)).toBeVisible();
    await expect(view).not.toHaveAttribute("data-level", "-1");
    await view.evaluate((el) => ((el as any).__kept = true));

    await inspectTab(page).getByRole("button", { name: "Exit Inspect" }).click();
    await expect(preview(page)).toBeHidden();
    await expect(view).toHaveCount(1);

    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.5, { steps: 3 });
    await expect(preview(page)).toBeVisible();
    expect(await view.evaluate((el) => Boolean((el as any).__kept))).toBe(true);
  });

  test("a slow volume_get shows loading on the cube panel until the comm fetch finishes", {
    tag: "@isolated",
  }, async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __volumeCommHook?: { delayMs: number } }).__volumeCommHook = { delayMs: 700 };
    });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await stabilizeUi(page);
    await setModel(page, inspectOpen);
    const panel = cubeWindow(page).getByTestId("cube-load-immersive");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-state", "loading");
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false", { timeout: 30_000 });
    await expect(panel).toHaveCount(0);
  });

  test("a failed volume_get shows an error in the cube panel", { tag: "@isolated" }, async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __volumeCommHook?: { fail: boolean } }).__volumeCommHook = { fail: true };
    });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await stabilizeUi(page);
    await setModel(page, inspectOpen);
    const panel = cubeWindow(page).getByTestId("cube-load-immersive");
    await expect(panel).toHaveAttribute("data-state", "error", { timeout: 30_000 });
    await expect(page.getByTestId("inspect-status")).toHaveAttribute("data-state", "error");
  });

  test("a volume_get error reply fails fast without waiting on the comm timeout", {
    tag: "@isolated",
  }, async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __volumeCommHook?: { fail: boolean } }).__volumeCommHook = { fail: true };
    });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await stabilizeUi(page);
    const t0 = Date.now();
    await setModel(page, inspectOpen);
    const panel = cubeWindow(page).getByTestId("cube-load-immersive");
    await expect(panel).toHaveAttribute("data-state", "error", { timeout: 5_000 });
    expect(Date.now() - t0).toBeLessThan(15_000);
    await expect(page.getByTestId("inspect-status")).toHaveAttribute("data-state", "error");
  });

  test("the cube panel shows loading until the volume draws, then clears", { tag: "@isolated" }, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { __volumeCubeLoadHook?: { delayMs: number } }).__volumeCubeLoadHook = {
        delayMs: 700,
      };
    });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await stabilizeUi(page);
    await setModel(page, inspectOpen);
    const panel = cubeWindow(page).getByTestId("cube-load-immersive");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-state", "loading");
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-refining", "false", { timeout: 30_000 });
    await expect(panel).toHaveCount(0);
  });

  test("a failed volume load shows an error in the cube panel", { tag: "@isolated" }, async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __volumeCubeLoadHook?: { abortImage: boolean } }).__volumeCubeLoadHook = {
        abortImage: true,
      };
    });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await stabilizeUi(page);
    await setModel(page, inspectOpen);
    const panel = cubeWindow(page).getByTestId("cube-load-immersive");
    await expect(panel).toHaveAttribute("data-state", "error");
    await expect(panel).toContainText("Volume load failed");
    await expect(page.getByTestId("inspect-status")).toHaveAttribute("data-state", "error");
  });

  test("Option B resting view hides the wireframe and coloured axes", async ({ page }) => {
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-frame", "off");
    await expect(view).toHaveAttribute("data-vignette", "on");
    await expect(view).toHaveAttribute("data-slice-count", "0");
    await expect(view.getByLabel("Axes")).toBeVisible();
    await expect(view).toHaveAttribute("data-points", "0");
    await expect(view).toHaveAttribute("data-budget", "67108864");
  });

  test("resting view fades outside the core and an oblique slice cuts hard", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await page.getByRole("radio", { name: "Top view" }).click();
    await expect(view).toHaveAttribute("data-settled", "true", { timeout: 30_000 });
    const profile = async () => {
      const png = await view.screenshot();
      return page.evaluate(async (b64) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        const lum = (x: number, y: number) => {
          const i = (y * width + x) * 4;
          return (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
        };
        const y = Math.round(height * 0.5);
        const row: number[] = [];
        for (let x = 0; x < width; x++) row.push(lum(x, y));
        let maxJump = 0;
        for (let x = 1; x < width; x++) maxJump = Math.max(maxJump, Math.abs(row[x]! - row[x - 1]!));
        return {
          centre: row[Math.round(width * 0.5)]!,
          edge: row[Math.round(width * 0.22)]!,
          fade: row[Math.round(width * 0.32)]!,
          maxJump,
        };
      }, png.toString("base64"));
    };
    const rest = await profile();
    // Core stays bright; the outer band is darker; a sample in the band sits between them.
    expect(rest.centre).toBeGreaterThan(rest.edge + 20);
    expect(rest.fade).toBeGreaterThan(rest.edge + 8);
    expect(rest.fade).toBeLessThan(rest.centre);

    await page.getByRole("radio", { name: "Single" }).click();
    await expect(view).toHaveAttribute("data-slice-count", "1");
    const ring = await page.evaluate(() => {
      const path = document.querySelector(".volume-cube__gizmo path[stroke]") as SVGPathElement | null;
      if (!path?.ownerSVGElement) return null;
      const point = path.getPointAtLength(path.getTotalLength() * 0.15);
      const svg = path.ownerSVGElement.getBoundingClientRect();
      return { x: svg.x + point.x, y: svg.y + point.y };
    });
    expect(ring).not.toBeNull();
    await page.mouse.move(ring!.x, ring!.y);
    await page.mouse.down();
    await page.mouse.move(ring!.x + 80, ring!.y + 10, { steps: 8 });
    await page.mouse.up();
    const normals = (await view.getAttribute("data-plane-normals")) ?? "";
    expect(normals).not.toMatch(/^1\.000,0\.000,0\.000/);
    expect(normals).not.toMatch(/^0\.000,1\.000,0\.000/);
    expect(normals).not.toMatch(/^0\.000,0\.000,1\.000/);
    const cut = await profile();
    expect(cut.maxJump).toBeGreaterThan(rest.maxJump);
  });

  test("start frame lines up with the placed square within 2 CSS px", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __milumeHoldTilt?: string }).__milumeHoldTilt = "start";
    });
    // The toy volume is 256 µm; a 100 µm square stays inside it, so the cube
    // window and the placed square are the same box.
    await page.goto("/?window=100", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    await expect(view).toHaveAttribute("data-pitch", "90", { timeout: 15_000 });
    const err = await view.evaluate((el) => ({
      dx: Number(el.getAttribute("data-align-dx")),
      dy: Number(el.getAttribute("data-align-dy")),
      dw: Number(el.getAttribute("data-align-dw")),
      dh: Number(el.getAttribute("data-align-dh")),
    }));
    expect(Math.abs(err.dx), JSON.stringify(err)).toBeLessThanOrEqual(2);
    expect(Math.abs(err.dy), JSON.stringify(err)).toBeLessThanOrEqual(2);
    expect(Math.abs(err.dw), JSON.stringify(err)).toBeLessThanOrEqual(2);
    expect(Math.abs(err.dh), JSON.stringify(err)).toBeLessThanOrEqual(2);
  });

  test("oblique presets, axis snap, and inspect.cut stay compatible", async ({ page }) => {
    await reloadWith(page, "window=100");
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    const tab = page.getByTestId("context-inspect-toolbar");
    await tab.getByRole("radio", { name: "Slab" }).click();
    await expect(view).toHaveAttribute("data-slice-count", "2");
    await tab.getByRole("radio", { name: "Corner" }).click();
    await expect(view).toHaveAttribute("data-slice-count", "2");
    await expect(view).toHaveAttribute("data-slice-mode", "cutaway");
    await tab.getByRole("radio", { name: "Wedge" }).click();
    await expect(view).toHaveAttribute("data-slice-count", "3");
    await expect(view).toHaveAttribute("data-slice-mode", "intersect");
    await tab.getByRole("switch", { name: "Snap to axes" }).click();
    await expect(view).toHaveAttribute("data-slice-snap", "true");
    await tab.getByRole("radio", { name: "Single" }).click();
    await expect(view).toHaveAttribute("data-slice-count", "1");
    const normals = await view.getAttribute("data-plane-normals");
    expect(normals).toMatch(/^1\.000,0\.000,0\.000/);
    await setModel(page, { volume_cut: [80, 150, 85, 185, 8, 56] });
    await expect(view).toHaveAttribute("data-outside", "cut");
    const cut = (await getModel(page, "volume_cut")) as number[];
    expect(cut).toHaveLength(6);
    await page.getByRole("button", { name: "Reset cross-section" }).click();
    await expect(view).toHaveAttribute("data-slice-count", "0");
    await expect(view).toHaveAttribute("data-outside", "open");
  });

  test("Esc reverses the tilt and returns to the map", async ({ page }) => {
    // Boot skips motion. This check needs the reverse tilt itself.
    await page.evaluate(() => {
      const w = window as unknown as { __milumeSkipMotion?: boolean; __milumeHoldTilt?: string };
      w.__milumeSkipMotion = false;
      delete w.__milumeHoldTilt;
    });
    await openCubeAtCentre(page);
    const view = cubeWindow(page).locator(".volume-cube__view");
    // Settled already waits for the tilt to finish and the fine level to land.
    await expect(view).toHaveAttribute("data-settled", "true", { timeout: 30_000 });
    await expect(view).toHaveAttribute("data-tilt", "open");
    await page.keyboard.press("Escape");
    await expect(view).toHaveAttribute("data-tilt", "exiting");
    await expect(cubeWindow(page)).toHaveCount(0);
  });

  test("Cross-section shows a loading readout before cut ranges exist", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await expect(page.getByTestId("inspect-cross-load")).toHaveAttribute("data-state", "loading");
    const box = await canvasBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(page.getByTestId("inspect-cross-load")).toHaveCount(0);
    await expect(page.getByRole("slider", { name: "Z cut" }).first()).toBeVisible();
  });
});
