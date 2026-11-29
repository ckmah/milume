import { expect, type Page } from "@playwright/test";

import { PSEUDOSPACE_COLORS } from "../../../milume/static/pseudospace-colors.js";
import { pseudospaceField, pseudospaceTraitValues, type Geom } from "../../src/widgets/landmarks/pseudospace";

import { test } from "../fixtures";

import {
  bootLandmarksHarness,
  canvasBox,
  clickLandmarkTool,
  drawLassoStroke,
  drawLassoStrokeFast,
  getModel,
  getZoom,
  setModel,
  shot,
  waitForEngine,
} from "../helpers";

function cssColorToHex(css: string): string {
  const t = css.trim().toLowerCase();
  if (t.startsWith("#")) return t;
  const m = t.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!m) return t;
  const hex = (n: string) => Number(n).toString(16).padStart(2, "0");
  return `#${hex(m[1]!)}${hex(m[2]!)}${hex(m[3]!)}`;
}

async function ensureLandmarksSectionOpen(page: Page) {
  const section = page.getByTestId("panel-section-landmarks");
  const open = await section.getByRole("button", { name: "Collapse Landmarks" }).count();
  if (!open) await section.locator(".landmarks-panel-section-header__main").click();
}

async function panelSwatchHex(page: Page, label: string) {
  await ensureLandmarksSectionOpen(page);
  const row = page.locator(".landmarks-layer-row").filter({
    has: page.getByText(label, { exact: true }),
  });
  const swatch = row.locator(".landmarks-layer-swatch").first();
  const bg = await swatch.evaluate((el) => getComputedStyle(el).backgroundColor);
  return cssColorToHex(bg);
}

function rgbFromHex(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function hueDegrees(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  if (max === min) return 0;
  const d = max - min;
  let h = 0;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return (h * 60 + 360) % 360;
}

function expectBufferHueMatchesStroke(strokeHex: string, bufferFillHex: string) {
  const [rs, gs, bs] = rgbFromHex(strokeHex);
  const [rb, gb, bb] = rgbFromHex(bufferFillHex);
  const strokeHue = hueDegrees(rs, gs, bs);
  const bufferHue = hueDegrees(rb, gb, bb);
  const delta = Math.min(Math.abs(strokeHue - bufferHue), 360 - Math.abs(strokeHue - bufferHue));
  expect(delta).toBeLessThan(28);
}

async function expectLandmarkColorsAligned(page: Page, ids: string[]) {
  const landmarks = (await getModel(page, "landmarks")) as { id: string }[];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const index = landmarks.findIndex((lm) => lm.id === id);
    expect(index).toBeGreaterThanOrEqual(0);
    const mapHex = await page.evaluate(
      (idx) => (window as any).__landmarksEngine.landmarkStrokeColor(idx) as string,
      index,
    );
    const panelHex = await panelSwatchHex(page, id);
    expect(panelHex).toBe(mapHex);
  }
}

const landmarkCount = async (page: Page) =>
  ((await getModel(page, "landmarks")) as unknown[]).length;
const lastLandmark = async (page: Page) =>
  ((await getModel(page, "landmarks")) as any[]).at(-1);

async function authoringDraft(page: Page) {
  return page.evaluate(() => (window as any).__landmarksEngine.getAuthoringDraft());
}

/**
 * Landmarks widget tier — functional coverage + 3 visual anchors:
 * rest chrome, selection+neighborhood, authoring commit.
 */
test.describe("LandmarksWidget", () => {
  test.beforeEach(async ({ page }) => {
    await bootLandmarksHarness(page);
  });

  test("zoom in/out/reset buttons change viewState", async ({ page }) => {
    const widget = page.locator(".landmarks").first();
    await shot(page, "rest", widget);

    const baseline = await getZoom(page);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(() => getZoom(page)).toBeGreaterThan(baseline);
    const afterIn = await getZoom(page);

    await page.getByRole("button", { name: "Zoom out" }).click();
    await expect.poll(() => getZoom(page)).toBeLessThan(afterIn);

    await page.getByRole("button", { name: "Reset view" }).click();
    await expect
      .poll(async () => Math.abs((await getZoom(page)) - baseline))
      .toBeLessThan(0.35);
  });

  test("landmark point authoring happy path", async ({ page }) => {
    const widget = page.locator(".landmarks").first();
    const before = await landmarkCount(page);
    await clickLandmarkTool(page, "Point");
    await expect.poll(() => getModel(page, "mode")).toBe("point");

    const box = await canvasBox(page);
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.45);
    await expect.poll(() => landmarkCount(page)).toBe(before + 1);
    const placed = await lastLandmark(page);
    expect(placed.type).toBe("point");
    expect(placed.vertices?.length).toBe(1);
    await shot(page, "after-place-point", widget);
  });

  test("line drag places a two-vertex landmark", async ({ page }) => {
    const before = await landmarkCount(page);
    await clickLandmarkTool(page, "Line");
    await expect.poll(() => getModel(page, "mode")).toBe("line");

    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.55, { steps: 8 });
    await page.mouse.up();

    await expect.poll(() => landmarkCount(page)).toBe(before + 1);
    const line = await lastLandmark(page);
    expect(line.type).toBe("line");
    expect(line.vertices?.length).toBe(2);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    expect(await authoringDraft(page)).toEqual({
      vertexCount: 0,
      lineStrokeActive: false,
      hasCursor: false,
    });
  });

  test("line click-click places one two-vertex landmark with no draft", async ({ page }) => {
    const before = await landmarkCount(page);
    await clickLandmarkTool(page, "Line");
    await expect.poll(() => getModel(page, "mode")).toBe("line");

    const box = await canvasBox(page);
    const clickAt = async (fx: number, fy: number) => {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    };
    await clickAt(0.35, 0.4);
    await expect.poll(async () => (await authoringDraft(page)).vertexCount).toBe(1);
    await clickAt(0.65, 0.55);

    await expect.poll(() => landmarkCount(page)).toBe(before + 1);
    expect(await landmarkCount(page)).toBe(before + 1);
    const line = await lastLandmark(page);
    expect(line.type).toBe("line");
    expect(line.vertices?.length).toBe(2);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
    expect(await authoringDraft(page)).toEqual({
      vertexCount: 0,
      lineStrokeActive: false,
      hasCursor: false,
    });
  });

  test("select mode map click does not create a cell selection", async ({ page }) => {
    await page.getByRole("radio", { name: "Select", exact: true }).click();
    await setModel(page, {
      selections: [
        {
          type: "lasso",
          vertices: [[0, 0], [100, 0], [50, 100]],
          point_indices: [0, 1, 2],
        },
      ],
      selected_kind: "selection",
      selected_index: 0,
    });
    const selBefore = ((await getModel(page, "selections")) as unknown[]).length;
    const box = await canvasBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect.poll(() => getModel(page, "selected_kind")).toBe("");
    expect(((await getModel(page, "selections")) as unknown[]).length).toBe(selBefore);
  });

  test("spline and shape are click-to-add only (no drag stroke)", async ({
    page,
  }) => {
    const box = await canvasBox(page);
    const at = (fx: number, fy: number) =>
      page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    const dragStroke = async (fx0: number, fy0: number, fx1: number, fy1: number) => {
      await page.mouse.move(box.x + box.width * fx0, box.y + box.height * fy0);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * fx1, box.y + box.height * fy1, { steps: 8 });
      await page.mouse.up();
    };

    await clickLandmarkTool(page, "Spline");
    await expect.poll(() => getModel(page, "mode")).toBe("spline");
    const beforeSpline = await landmarkCount(page);
    await dragStroke(0.3, 0.3, 0.36, 0.34);
    expect(await landmarkCount(page)).toBe(beforeSpline);
    await page.keyboard.press("Escape");

    await at(0.32, 0.32);
    await at(0.48, 0.28);
    await page.keyboard.press("Enter");
    await expect.poll(() => landmarkCount(page)).toBe(beforeSpline + 1);
    const spline = await lastLandmark(page);
    expect(spline.type).toBe("spline");
    expect(spline.vertices?.length).toBe(2);

    await clickLandmarkTool(page, "Shape");
    await expect.poll(() => getModel(page, "mode")).toBe("shape");
    const beforeShape = beforeSpline + 1;
    await dragStroke(0.6, 0.35, 0.75, 0.5);
    expect(await landmarkCount(page)).toBe(beforeShape);
    await page.keyboard.press("Escape");

    await at(0.6, 0.35);
    await at(0.72, 0.38);
    await at(0.66, 0.52);
    await page.keyboard.press("Enter");
    await expect.poll(() => landmarkCount(page)).toBe(beforeShape + 1);
    const shape = await lastLandmark(page);
    expect(shape.type).toBe("shape");
    expect(shape.vertices?.length).toBe(3);
  });

  test("selection neighborhood: highlight, Shift+wheel radius, radius gradient vs knn edges", async ({
    page,
  }) => {
    const widget = page.locator(".landmarks").first();
    const selectionOverlay = () =>
      page.evaluate(() => (window as any).__landmarksEngine.getSelectionOverlay());
    const hoodOverlay = () =>
      page.evaluate(() => (window as any).__landmarksEngine.getNeighborhoodOverlay());

    // Focusing a landmark leaves every selection unhighlighted and unoutlined.
    await setModel(page, { selected_kind: "landmark", selected_index: 0 });
    await expect.poll(async () => (await selectionOverlay()).length).toBeGreaterThan(0);
    for (const row of await selectionOverlay()) {
      expect(row.selected).toBe(false);
      expect(row.lineWidth).toBe(0);
    }

    // Focusing a selection highlights its points, still without an outline.
    await setModel(page, { selected_kind: "selection", selected_index: 0 });
    await expect
      .poll(async () => (await selectionOverlay()).find((r: any) => r.index === 0)?.selected)
      .toBe(true);
    const active = (await selectionOverlay()).find((r: any) => r.index === 0);
    expect(active.pointCount).toBeGreaterThan(0);
    expect(active.lineWidth).toBe(0);
    expect(active.lineAlpha).toBe(0);
    await shot(page, "selection-neighborhood", widget);

    // Radius neighborhood: a soft bitmap gradient covering the radius (ADR 0004), no disks or edges.
    let hood = await hoodOverlay();
    expect(hood.mode).toBe("radius");
    expect(hood.radiusGradient).toBe(true);
    expect(hood.gradientKind).toBe("bitmap");
    expect(hood.gradientSeedCount).toBeGreaterThan(0);
    expect(hood.radiusDiskCount).toBe(0);
    expect(hood.edgeCount).toBe(0);
    expect(hood.radius).toBeGreaterThan(0);
    expect(hood.gradientBakeRadius).toBeGreaterThanOrEqual(hood.radius);

    // Shift+wheel on either axis grows, then shrinks, the radius.
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const radius = async () =>
      Number(((await getModel(page, "selections")) as any[])[0].neighborhood_radius);
    await page.keyboard.down("Shift");
    for (const [dx, dy] of [
      [0, -120],
      [-120, 0],
    ] as const) {
      const start = await radius();
      await page.mouse.wheel(dx, dy);
      await expect.poll(radius).toBeGreaterThan(start);
      const grown = await radius();
      await page.mouse.wheel(-dx, -dy);
      await expect.poll(radius).toBeLessThan(grown);
    }
    await page.keyboard.up("Shift");

    // k-NN neighborhood: edge lines only for small selections (see neighborhood-perf.js).
    const sels = (await getModel(page, "selections")) as any[];
    const smallSeeds = Array.from({ length: 40 }, (_, i) => i);
    await setModel(page, {
      selections: [
        {
          id: "knn-small",
          type: "points",
          point_indices: smallSeeds,
          neighborhood: "knn",
          neighborhood_k: 8,
        },
        ...sels.slice(1),
      ],
      selected_kind: "selection",
      selected_index: 0,
    });
    await expect.poll(async () => (await hoodOverlay()).mode).toBe("knn");
    await expect.poll(async () => (await hoodOverlay()).knnEdgeLinesDrawn).toBe(true);
    await expect.poll(async () => (await hoodOverlay()).edgeCount).toBeGreaterThan(0);
    hood = await hoodOverlay();
    expect(hood.radiusGradient).toBe(false);
    expect(hood.radiusDiskCount).toBe(0);
  });

  test("Select / Node / Move / Probe and lasso geometry control", async ({ page }) => {
    for (const name of ["Select", "Node", "Move", "Probe"]) {
      await expect(page.getByRole("radio", { name, exact: true })).toBeVisible();
    }
    // Geometry is a right-click menu on the lasso button, not a ModeToggle radio.
    await expect(page.getByRole("radio", { name: "Selection", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Lasso/i })).toBeVisible();

    await page.getByRole("button", { name: /Lasso/i }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("lasso");
    for (const [radio, mode] of [
      ["Move", "move"],
      ["Probe", "probe"],
      ["Node", "node"],
      ["Select", "select"],
    ] as const) {
      await page.getByRole("radio", { name: radio, exact: true }).click();
      await expect.poll(() => getModel(page, "mode")).toBe(mode);
    }
  });

  test("select pin via model + Esc clears", async ({ page }) => {
    const pin = () => page.evaluate(() => (window as any).__landmarksEngine.getInspectPin());
    await page.getByRole("radio", { name: "Select", exact: true }).click();
    await setModel(page, { selected_kind: "", selected_index: -1 });
    await expect.poll(pin).toBeNull();

    await setModel(page, { selected_kind: "molecule", selected_index: 0 });
    await expect.poll(pin).toEqual({ kind: "molecule", index: 0 });

    await page.locator("canvas.landmarks__webgl").first().focus();
    await page.keyboard.press("Escape");
    await expect.poll(pin).toBeNull();
    expect(await getModel(page, "selected_kind")).toBe("");
  });

  test("Inspect without a 3D image places the square and opens no cube", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await expect(page.getByTestId("context-inspect-no-volume")).toHaveText(
      "No 3D image: build the widget from a SpatialData with a 3D image",
    );
    const before = await getModel(page, "selections");
    const box = await canvasBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect.poll(async () => getModel(page, "inspect_cx")).not.toBeNull();
    await expect(page.getByRole("dialog", { name: "Cube" })).toHaveCount(0);
    // Placement only: no inspect selection is committed.
    expect(await getModel(page, "selections")).toEqual(before);
    // The Inspect pill (armed: no cube to open) stands in for the tool pill; Exit leaves Inspect.
    const pill = page.getByTestId("inspect-pill");
    await expect(pill).toHaveAttribute("data-state", "armed");
    await pill.getByRole("button", { name: "Exit Inspect" }).click();
    await expect(page.getByTestId("context-inspect-no-volume")).toHaveCount(0);
    await expect.poll(() => getModel(page, "mode")).toBe("select");
  });

  test("Inspect without a 3D image: Esc leaves it for the tool pill", async ({ page }) => {
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    const pill = page.getByTestId("inspect-pill");
    await expect(pill).toHaveAttribute("data-state", "armed");
    await expect(page.getByRole("toolbar", { name: "Drawing tools" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(pill).toHaveCount(0);
    await expect(page.getByRole("toolbar", { name: "Drawing tools" })).toBeVisible();
    await expect.poll(() => getModel(page, "mode")).toBe("select");
  });

  test("context toolbar docks at bottom center for selected landmark", async ({
    page,
  }) => {
    await setModel(page, {
      landmarks: [
        {
          id: "lm-line",
          type: "line",
          vertices: [
            [2500, 800],
            [2800, 1000],
          ],
          buffer_width: 40,
          buffer_side: "both",
          line_style: "solid",
          color: "#00e5ff",
        },
      ],
      selected_kind: "landmark",
      selected_index: 0,
    });

    const bar = page.getByTestId("context-selection-toolbar");
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute("data-placement", "dock");
    const widgetBox = await page.locator(".landmarks").first().boundingBox();
    const box = await bar.boundingBox();
    expect(box && widgetBox).toBeTruthy();
    expect(box!.y + box!.height).toBeGreaterThan(widgetBox!.y + widgetBox!.height * 0.6);

    const first = async () => ((await getModel(page, "landmarks")) as any[])[0];
    await page.getByTestId("context-line-style").click();
    await expect.poll(async () => (await first()).line_style).toBe("dashed");

    await page.getByTestId("context-buffer-toggle").click();
    await expect(page.getByTestId("context-buffer-panel")).toBeVisible();
    await page.getByTestId("context-buffer-both").click();
    await expect.poll(async () => (await first()).buffer_side).toBe("right");
  });

  test("context toolbar promote from selection neighborhood", async ({
    page,
  }) => {
    const xb = (await getModel(page, "x_bounds")) as [number, number];
    const yb = (await getModel(page, "y_bounds")) as [number, number];
    const [x0, x1] = xb;
    const [y0, y1] = yb;
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const dx = (x1 - x0) * 0.35;
    const dy = (y1 - y0) * 0.35;
    await setModel(page, {
      selected_kind: "selection",
      selected_index: 0,
      selections: [
        {
          id: "lasso-1",
          type: "polygon",
          vertices: [
            [mx - dx, my - dy],
            [mx + dx, my - dy],
            [mx + dx, my + dy],
            [mx - dx, my + dy],
          ],
          neighborhood: "knn",
          neighborhood_k: 4,
        },
      ],
    });

    await expect(page.getByTestId("context-selection-toolbar")).toBeVisible();
    await expect(page.getByTestId("context-hood-knn-mode")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    const selections = async () => (await getModel(page, "selections")) as any[];
    await page.getByTestId("promote-neighborhood").click();
    // The seeds plus their neighbours become a new, focused point selection.
    await expect.poll(async () => (await selections()).length).toBe(2);
    const promoted = (await selections())[1];
    expect(promoted.type).toBe("points");
    expect(promoted.point_indices.length).toBeGreaterThan(0);
    expect(await getModel(page, "selected_index")).toBe(1);
  });

  test("toolbar: interaction order, lasso and landmark dropdowns, cube icon", async ({ page }) => {
    const bar = page.getByRole("toolbar", { name: "Drawing tools" });
    const radios = bar.getByRole("radio");
    const names = await radios.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    expect(names).toEqual(["Select", "Move", "Inspect", "Probe", "Node"]);
    await expect(bar.locator('[aria-label="Inspect"] svg.lucide-box')).toHaveCount(1);
    const landmark = bar.getByRole("button", { name: /Spline\. Right-click for landmark menu/ });
    await landmark.click();
    await expect.poll(() => getModel(page, "mode")).toBe("spline");
    await landmark.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Point/ }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("point");
    await bar.getByRole("radio", { name: "Select" }).click();
    await bar.getByRole("button", { name: /Point\. Right-click for landmark menu/ }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("point");
  });

  test("toolbar: landmark dropdown defaults to spline on a fresh widget", async ({
    page,
  }) => {
    await page.reload();
    await waitForEngine(page);
    const bar = page.getByRole("toolbar", { name: "Drawing tools" });
    await expect(
      bar.getByRole("button", { name: /Spline\. Right-click for landmark menu/ }),
    ).toBeVisible();
    await bar.getByRole("radio", { name: "Select" }).click();
    await bar.getByRole("button", { name: /Spline\. Right-click for landmark menu/ }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("spline");
  });

  test("active lasso keeps its colours on hover in dark mode", async ({ page }) => {
    const lasso = page.getByRole("button", { name: /Lasso\. Right-click for shape menu/ });
    await lasso.click();
    await lasso.hover();
    const [bg, fg] = await lasso.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
    expect(bg).not.toBe(fg);
    const select = page.getByRole("radio", { name: "Select" });
    await select.click();
    await select.hover();
    const onBg = await select.evaluate((el) => getComputedStyle(el).backgroundColor);
    await lasso.click();
    await lasso.hover();
    expect(await lasso.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(onBg);
  });

  test("at 600px width the main toolbar and View CTA do not overlap", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 900 });
    const widget = page.locator(".landmarks").first();
    await expect(widget).toBeVisible();

    const overlapCount = await page.evaluate(() => {
      const root = document.querySelector(".landmarks");
      if (!root) return -1;
      const main = root.querySelector(
        '[role="toolbar"][aria-label="Drawing tools"]',
      ) as HTMLElement | null;
      const view = root.querySelector('[data-testid="view-cta"]') as HTMLElement | null;
      if (!main || !view) return -1;

      const rects = [main.getBoundingClientRect(), view.getBoundingClientRect()];
      let count = 0;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i]!;
          const b = rects[j]!;
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
            count += 1;
          }
        }
      }
      return count;
    });
    expect(overlapCount).toBe(0);
  });

  test("side panels collapse to a peek tab and come back", async ({ page }) => {
    // Collapse buttons sit beside their panels, not on them.
    for (const side of ["left", "right"] as const) {
      const dock = await page.locator(`.landmarks__chrome-dock--${side}`).boundingBox();
      const btn = await page.getByRole("button", { name: `Collapse ${side} panel` }).boundingBox();
      expect(dock && btn).toBeTruthy();
      if (side === "left") expect(btn!.x).toBeGreaterThanOrEqual(dock!.x + dock!.width);
      else expect(btn!.x + btn!.width).toBeLessThanOrEqual(dock!.x);
    }

    const left = page.locator(".landmarks__chrome-dock--left");
    await page.getByRole("button", { name: "Collapse left panel" }).click();
    await expect(left).toHaveAttribute("data-collapsed", "true");
    // A collapsed dock is inert: its controls cannot take focus.
    const focusable = (loc: typeof left) =>
      loc.locator("button").first().evaluate((el: HTMLElement) => {
        el.focus();
        return document.activeElement === el;
      });
    expect(await focusable(left)).toBe(false);
    await page.getByRole("button", { name: "Show left panel" }).click();
    expect(await focusable(left)).toBe(true);
    await expect(left).toHaveAttribute("data-collapsed", "false");
    const box = await canvasBox(page);
    await page.mouse.click(box.x + 5, box.y + box.height - 5); // focus the widget
    const right = page.locator(".landmarks__chrome-dock--right");
    await page.keyboard.press("]");
    await expect(right).toHaveAttribute("data-collapsed", "true");
    await page.keyboard.press("]");
    await expect(right).toHaveAttribute("data-collapsed", "false");
  });

  test("hold Space to pan in any tool without changing the mode", async ({ page }) => {
    const box = await canvasBox(page);
    const target = () =>
      page.evaluate(() => (window as any).__landmarksEngine.getViewState()?.target as number[]);
    const selectionCount = async () => ((await getModel(page, "selections")) as unknown[]).length;
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;
    const drag = async () => {
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 80, cy + 40, { steps: 6 });
      await page.mouse.up();
    };

    // Plain drag in Select does not pan.
    const before = await target();
    await drag();
    expect(await target()).toEqual(before);

    // Lasso armed, Space held: the drag pans instead of drawing, and the tool stays.
    await page.keyboard.press("l");
    await expect.poll(() => getModel(page, "mode")).toBe("lasso");
    const selections = await selectionCount();
    await page.keyboard.down(" ");
    await drag();
    await page.keyboard.up(" ");
    const after = await target();
    expect(Math.abs(after[0]! - before[0]!) + Math.abs(after[1]! - before[1]!)).toBeGreaterThan(0);
    expect(await getModel(page, "mode")).toBe("lasso");
    expect(await selectionCount()).toBe(selections);

    // Released: the lasso draws again (no pan).
    const settled = await target();
    await drag();
    expect(await target()).toEqual(settled);
  });

  test("lasso stroke commits a selection; survives deck picking-canvas mouseleave", async ({
    page,
  }) => {
    const before = ((await getModel(page, "selections")) as unknown[]).length;
    await page.getByRole("button", { name: /Lasso/i }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("lasso");
    const box = await canvasBox(page);
    await drawLassoStroke(page, box, {
      afterPress: async () => {
        await page.evaluate(() => {
          const canvas = document.querySelector("canvas.landmarks__webgl");
          canvas?.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true, relatedTarget: null }));
        });
      },
    });
    await expect.poll(async () => ((await getModel(page, "selections")) as unknown[]).length).toBeGreaterThan(
      before,
    );
    const sel = ((await getModel(page, "selections")) as { point_indices: number[] }[]).at(-1);
    expect(sel?.point_indices?.length ?? 0).toBeGreaterThan(0);
  });

  test("lasso stroke survives picking-canvas mouseleave with foreign relatedTarget", async ({
    page,
  }) => {
    const before = ((await getModel(page, "selections")) as unknown[]).length;
    await page.getByRole("button", { name: /Lasso/i }).click();
    const box = await canvasBox(page);
    await drawLassoStroke(page, box, {
      inset: 0.12,
      afterPress: async () => {
        await page.evaluate(() => {
          const canvas = document.querySelector("canvas.landmarks__webgl");
          const foreign = document.createElement("canvas");
          foreign.id = "deck-picking-swap-stub";
          document.body.appendChild(foreign);
          ((window as any).__e2eUndo ??= []).push(() => foreign.remove());
          canvas?.dispatchEvent(
            new MouseEvent("mouseleave", { bubbles: true, relatedTarget: foreign }),
          );
        });
      },
    });
    await expect.poll(async () => ((await getModel(page, "selections")) as unknown[]).length).toBeGreaterThan(
      before,
    );
    const sel = ((await getModel(page, "selections")) as { point_indices: number[] }[]).at(-1);
    expect(sel?.point_indices?.length ?? 0).toBeGreaterThan(0);
  });

  test("lasso stroke survives mouseleave when relatedTarget is the anywidget shadow host", async ({
    page,
  }) => {
    const before = ((await getModel(page, "selections")) as unknown[]).length;
    await page.getByRole("button", { name: /Lasso/i }).click();
    const box = await canvasBox(page);
    await drawLassoStroke(page, box, {
      inset: 0.12,
      afterPress: async () => {
        await page.evaluate(() => {
          const canvas = document.querySelector("canvas.landmarks__webgl");
          let host = document.getElementById("molab-anywidget-host");
          if (!host) {
            host = document.createElement("div");
            host.id = "molab-anywidget-host";
            document.body.appendChild(host);
            const created = host;
            ((window as any).__e2eUndo ??= []).push(() => created.remove());
          }
          canvas?.dispatchEvent(
            new MouseEvent("mouseleave", { bubbles: true, relatedTarget: host }),
          );
        });
      },
    });
    await expect.poll(async () => ((await getModel(page, "selections")) as unknown[]).length).toBeGreaterThan(
      before,
    );
  });

  test("fast lasso drag commits a selection (not treated as a click)", async ({ page }) => {
    const before = ((await getModel(page, "selections")) as unknown[]).length;
    await page.getByRole("button", { name: /Lasso/i }).click();
    await expect.poll(() => getModel(page, "mode")).toBe("lasso");
    const box = await canvasBox(page);
    await drawLassoStrokeFast(page, box);
    await expect.poll(async () => ((await getModel(page, "selections")) as unknown[]).length).toBeGreaterThan(
      before,
    );
    const sel = ((await getModel(page, "selections")) as { point_indices: number[] }[]).at(-1);
    expect(sel?.point_indices?.length ?? 0).toBeGreaterThan(0);
    if (process.env.E2E_PR_EVIDENCE === "1") {
      await page.locator(".landmarks").first().screenshot({
        path: "/opt/cursor/artifacts/fast-lasso-after.png",
      });
    }
  });

  test("lasso stroke commits under CSS scale on the widget host", async ({ page }) => {
    await page.evaluate(() => {
      const root = document.querySelector(".landmarks") as HTMLElement | null;
      if (!root) return;
      root.style.transform = "scale(0.82)";
      root.style.transformOrigin = "top left";
    });
    const before = ((await getModel(page, "selections")) as unknown[]).length;
    await page.getByRole("button", { name: /Lasso/i }).click();
    const box = await canvasBox(page);
    await drawLassoStroke(page, box, { inset: 0.18 });
    await expect.poll(async () => ((await getModel(page, "selections")) as unknown[]).length).toBeGreaterThan(
      before,
    );
    const sel = ((await getModel(page, "selections")) as { point_indices: number[] }[]).at(-1);
    expect(sel?.point_indices?.length ?? 0).toBeGreaterThan(0);
  });

  test("rulers: labels sit on the data and follow a pan; a grid line at every tick above the map", async ({
    page,
  }) => {
    await setModel(page, { show_rulers: true });
    const rulers = page.getByTestId("canvas-rulers");
    const yTicks = rulers.locator(".landmarks-ruler--y .landmarks-ruler-tick");
    const xTicks = rulers.locator(".landmarks-ruler--x .landmarks-ruler-tick");
    await expect(yTicks.first()).toBeVisible();
    const box = await canvasBox(page);
    /** Each tick label's value and its centre, next to where the view puts that value. */
    const layout = () =>
      page.evaluate(
        ({ b }) => {
          const vs = (window as any).__landmarksEngine.getViewState();
          const k = 2 ** vs.zoom;
          const read = (sel: string, axis: 0 | 1) =>
            [...document.querySelectorAll(sel)].map((el) => {
              const r = el.getBoundingClientRect();
              const value = Number(el.getAttribute("data-value"));
              const at = axis
                ? b.y + b.height / 2 + (value - vs.target[1]) * k
                : b.x + b.width / 2 + (value - vs.target[0]) * k;
              return { value, centre: axis ? r.y + r.height / 2 : r.x + r.width / 2, at };
            });
          return {
            x: read(".landmarks-ruler--x .landmarks-ruler-tick", 0),
            y: read(".landmarks-ruler--y .landmarks-ruler-tick", 1),
          };
        },
        { b: box },
      );
    const onData = (ticks: { centre: number; at: number }[]) =>
      ticks.every((t) => Math.abs(t.centre - t.at) < 2);
    // Once the rulers have risen in.
    await expect.poll(async () => { const l = await layout(); return onData(l.x) && onData(l.y); }).toBe(true);
    const before = await layout();

    // Pan down: the data moves down, and so does each Y label.
    await page.getByRole("radio", { name: "Move", exact: true }).click();
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 60, { steps: 6 });
    await page.mouse.up();
    const after = await layout();
    expect(onData(after.y)).toBe(true);
    // Per value kept on screen: how far its label and its data point moved.
    const moved = before.y.flatMap((t) => {
      const same = after.y.find((u) => u.value === t.value);
      return same ? [{ label: same.centre - t.centre, data: same.at - t.at }] : [];
    });
    expect(moved.length).toBeGreaterThan(0);
    for (const m of moved) {
      expect(m.data).toBeGreaterThan(10);
      expect(Math.abs(m.label - m.data)).toBeLessThan(2);
    }

    // One full-length grid line per tick, over the map, never hit by the pointer.
    const grid = rulers.locator(".landmarks-ruler-grid");
    await expect(grid.locator(".landmarks-ruler-grid-line--x")).toHaveCount(await xTicks.count());
    await expect(grid.locator(".landmarks-ruler-grid-line--y")).toHaveCount(await yTicks.count());
    const stack = await page.evaluate(() => {
      const canvas = document.querySelector("canvas.landmarks__webgl")!;
      const g = document.querySelector(".landmarks-ruler-grid")!;
      const line = g.querySelector(".landmarks-ruler-grid-line--y")!;
      const overlay = g.closest("[data-testid=canvas-rulers]")!;
      const host = canvas.closest(".landmarks__plot-host")!;
      return {
        after: Boolean(canvas.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING),
        above: Number(getComputedStyle(overlay).zIndex) > (Number(getComputedStyle(host).zIndex) || 0),
        pointer: getComputedStyle(line).pointerEvents,
        width: line.getBoundingClientRect().width,
        gridWidth: g.getBoundingClientRect().width,
      };
    });
    expect(stack.after).toBe(true);
    expect(stack.above).toBe(true);
    expect(stack.pointer).toBe("none");
    expect(stack.width).toBeCloseTo(stack.gridWidth, 0);
    await expect(rulers.locator(".landmarks-ruler-cross")).toHaveCount(0);
  });

  test("Space pans on the first try: pointer over the map, never clicked", async ({ page }) => {
    const box = await canvasBox(page);
    const target = () =>
      page.evaluate(() => (window as any).__landmarksEngine.getViewState()?.target as number[]);
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;
    const spaceDrag = async () => {
      await page.keyboard.down(" ");
      await page.mouse.down();
      await page.mouse.move(cx + 80, cy + 40, { steps: 6 });
      await page.mouse.up();
      await page.keyboard.up(" ");
      await page.mouse.move(cx, cy);
    };
    const panned = (a: number[], b: number[]) => Math.abs(b[0]! - a[0]!) + Math.abs(b[1]! - a[1]!) > 0;

    // Fresh load, focus on the page body: hovering the map is enough.
    await page.mouse.move(cx, cy, { steps: 3 });
    const t0 = await target();
    await spaceDrag();
    expect(panned(t0, await target())).toBe(true);

    // Focus in an editor outside the widget (a notebook cell): the pointer over
    // the map still wins, and the space is not typed.
    const textarea = await page.evaluateHandle(() => {
      const el = document.createElement("textarea");
      el.setAttribute("aria-label", "Outside editor");
      el.style.cssText = "position:fixed;left:0;top:0;width:60px;height:24px;z-index:9999";
      document.body.append(el);
      el.focus();
      return el;
    });
    await page.mouse.move(cx + 4, cy + 4, { steps: 3 });
    await page.mouse.move(cx, cy);
    const t1 = await target();
    await spaceDrag();
    expect(panned(t1, await target())).toBe(true);
    expect(await textarea.evaluate((el) => (el as HTMLTextAreaElement).value)).toBe("");

    // Typing there with the pointer parked over the map types its spaces.
    await textarea.evaluate((el) => (el as HTMLTextAreaElement).focus());
    const t2 = await target();
    await page.keyboard.type("a b");
    expect(await textarea.evaluate((el) => (el as HTMLTextAreaElement).value)).toBe("a b");
    expect(await target()).toEqual(t2);

    // Over a side panel (not the map) the space is typed, even after a move there.
    const panel = (await page.locator(".landmarks__chrome-dock--right").boundingBox())!;
    await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2, { steps: 3 });
    await page.mouse.move(panel.x + panel.width / 2 + 4, panel.y + panel.height / 2);
    await page.keyboard.type(" c");
    expect(await textarea.evaluate((el) => (el as HTMLTextAreaElement).value)).toBe("a b c");
    expect(await target()).toEqual(t2);
  });

  test("Inspect (I) works with pointer over the map, never clicked", async ({ page }) => {
    const box = await canvasBox(page);
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;
    await page.mouse.move(cx, cy, { steps: 3 });
    await page.keyboard.press("i");
    await expect.poll(() => getModel(page, "mode")).toBe("inspect");
  });

  test("landmark panel swatch matches map stroke (id hash, delete, reorder)", async ({
    page,
  }) => {
    const [xMin, xMax] = (await getModel(page, "x_bounds")) as [number, number];
    const [yMin, yMax] = (await getModel(page, "y_bounds")) as [number, number];
    const cx = (xMin + xMax) / 2;
    const cy = (yMin + yMax) / 2;
    const landmarks = [
      {
        id: "vessel",
        type: "line",
        vertices: [[cx - 120, cy - 40], [cx + 80, cy + 20]],
      },
      {
        id: "tumour nest",
        type: "shape",
        vertices: [
          [cx - 60, cy + 60],
          [cx + 40, cy + 50],
          [cx + 30, cy + 120],
          [cx - 50, cy + 110],
        ],
        tension: 0,
      },
    ];
    await setModel(page, {
      landmarks,
      selections: [],
      selected_kind: "",
      selected_index: -1,
    });
    await waitForEngine(page);
    await expectLandmarkColorsAligned(page, ["vessel", "tumour nest"]);

    await setModel(page, {
      landmarks: [landmarks[0]],
    });
    await waitForEngine(page);
    await expectLandmarkColorsAligned(page, ["vessel"]);

    await setModel(page, {
      landmarks: [
        landmarks[1],
        {
          id: "crypt",
          type: "point",
          vertices: [[cx, cy]],
        },
      ],
    });
    await waitForEngine(page);
    await expectLandmarkColorsAligned(page, ["tumour nest", "crypt"]);

    await setModel(page, {
      landmarks: [landmarks[1]!, landmarks[0]!],
    });
    await waitForEngine(page);
    await expectLandmarkColorsAligned(page, ["tumour nest", "vessel"]);
  });

  test("landmark panel swatch matches map stroke (explicit color, reorder)", async ({
    page,
  }) => {
    const [xMin, xMax] = (await getModel(page, "x_bounds")) as [number, number];
    const [yMin, yMax] = (await getModel(page, "y_bounds")) as [number, number];
    const cx = (xMin + xMax) / 2;
    const cy = (yMin + yMax) / 2;
    const explicit = "#e85d04";
    const landmarks = [
      {
        id: "vessel",
        type: "line",
        vertices: [[cx - 100, cy], [cx + 60, cy + 30]],
      },
      {
        id: "custom crypt",
        type: "point",
        color: explicit,
        vertices: [[cx, cy - 40]],
      },
    ];
    await setModel(page, {
      landmarks,
      selections: [],
      selected_kind: "",
      selected_index: -1,
    });
    await waitForEngine(page);
    await expectLandmarkColorsAligned(page, ["vessel", "custom crypt"]);

    await setModel(page, {
      landmarks: [landmarks[1]!, landmarks[0]!],
    });
    await waitForEngine(page);
    await expectLandmarkColorsAligned(page, ["custom crypt", "vessel"]);
    const panelHex = await panelSwatchHex(page, "custom crypt");
    expect(panelHex).toBe(explicit);
  });

  test("buffered spline: swatch matches stroke; buffer tint matches stroke hue", async ({
    page,
  }) => {
    const [xMin, xMax] = (await getModel(page, "x_bounds")) as [number, number];
    const [yMin, yMax] = (await getModel(page, "y_bounds")) as [number, number];
    const cx = (xMin + xMax) / 2;
    const cy = (yMin + yMax) / 2;
    const landmarks = [
      {
        id: "vessel",
        type: "line",
        vertices: [[cx - 140, cy - 20], [cx - 40, cy + 10]],
        buffer_width: 0,
      },
      {
        id: "tumour nest",
        type: "point",
        vertices: [[cx + 80, cy + 70]],
        buffer_width: 0,
      },
      {
        id: "artery",
        type: "spline",
        tension: 0.35,
        buffer_width: 72,
        buffer_side: "both",
        vertices: [
          [cx - 90, cy - 50],
          [cx - 20, cy - 30],
          [cx + 50, cy - 10],
          [cx + 110, cy + 15],
        ],
      },
    ];
    await setModel(page, {
      landmarks,
      selections: [],
      selected_kind: "",
      selected_index: -1,
    });
    await waitForEngine(page);

    await expectLandmarkColorsAligned(page, ["artery"]);
    const strokeHex = await page.evaluate(
      (idx) => (window as any).__landmarksEngine.landmarkStrokeColor(idx) as string,
      2,
    );
    const bufferFillHex = await page.evaluate(
      (idx) => (window as any).__landmarksEngine.landmarkBufferFillColor(idx) as string,
      2,
    );
    expect(strokeHex).toBe("#ff2d95");
    expect(bufferFillHex).toBeTruthy();
    expectBufferHueMatchesStroke(strokeHex!, bufferFillHex!);
    const panelHex = await panelSwatchHex(page, "artery");
    expect(panelHex).toBe(strokeHex);
  });

  test("pseudospace groups landmarks and colors cells", async ({ page }) => {
    await ensureLandmarksSectionOpen(page);
    const scatterColors = () =>
      page.evaluate(() =>
        ((window as any).__landmarksEngine.getScatterPointsInWindow(0, 0, 1e9) as { color: number[] }[]).map(
          (point) => point.color.slice(0, 3).join(","),
        ),
      );
    const categoryColors = await scatterColors();

    const sparkle = page.getByTestId("pseudospace-sparkle");
    await expect(sparkle).toHaveAttribute("aria-pressed", "false");
    const readPseudospace = () =>
      page.evaluate(() => {
        const points = (window as any).__landmarksEngine.getPoints() as number[][];
        const landmarks = (window as any).__landmarksModel.get("landmarks") as {
          id: string;
          type: string;
          vertices: number[][];
        }[];
        const order = [
          ...document.querySelectorAll(
            "[data-testid='pseudospace-group'] [data-testid^='pseudospace-row-']",
          ),
        ].map((el) => (el.getAttribute("data-testid") || "").replace("pseudospace-row-", ""));
        const values = (window as any).__landmarksModel.get("pseudospace") as (number | null)[] | null;
        return { points, landmarks, order, values };
      });
    const matchesField = (snap: Awaited<ReturnType<typeof readPseudospace>>) => {
      const byId = new Map(snap.landmarks.map((item) => [item.id, item]));
      const ordered: Geom[] = snap.order.map((id) => {
        const item = byId.get(id);
        const type = item?.type;
        const kind = type === "line" || type === "spline" || type === "shape" ? type : "point";
        return {
          id,
          kind,
          vertices: (item?.vertices ?? []).map((vertex) => ({
            x: Number(vertex[0]) || 0,
            y: Number(vertex[1]) || 0,
          })),
        };
      });
      const expected = pseudospaceTraitValues(
        pseudospaceField(
          snap.points.map((point) => ({ x: point[0]!, y: point[1]! })),
          ordered,
        ),
      );
      expect(snap.values).toEqual(expect.any(Array));
      expect(expected).toEqual(expect.any(Array));
      expect(snap.values!.length).toBe(expected!.length);
      expect(snap.values!.length).toBe(snap.points.length);
      for (let i = 0; i < expected!.length; i++) {
        const want = expected![i];
        const got = snap.values![i];
        if (want == null) expect(got).toBeNull();
        else expect(Math.abs((got ?? Number.NaN) - want)).toBeLessThanOrEqual(1e-9);
      }
    };
    expect(await readPseudospace().then((snap) => snap.values ?? null)).toBeNull();
    await sparkle.click();
    await expect(sparkle).toHaveAttribute("aria-pressed", "true");
    const state = () =>
      page.evaluate(() => (window as any).__landmarksEngine.getPseudospaceState() as {
        badges: string[];
        painted: number;
      });
    const groupLabels = () =>
      page.getByTestId("pseudospace-group").getByTestId("pseudospace-index").allTextContents();

    const dragHandleTo = async (id: string, target: ReturnType<Page["getByTestId"]>) => {
      const handle = page.getByTestId(`pseudospace-handle-${id}`);
      const from = await handle.boundingBox();
      const to = await target.boundingBox();
      expect(from && to).toBeTruthy();
      await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
      await page.mouse.down();
      await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height - 4, { steps: 12 });
      await page.mouse.up();
    };

    await dragHandleTo("harness-line", page.getByTestId("pseudospace-group"));
    await expect.poll(async () => (await groupLabels()).length).toBe(1);
    await expect.poll(async () => (await state()).painted).toBe(0);
    await expect.poll(async () => (await readPseudospace()).values ?? null).toBeNull();

    await dragHandleTo("harness-point", page.getByTestId("pseudospace-group"));
    await expect.poll(async () => (await state()).painted).toBeGreaterThan(0);
    await expect.poll(async () => {
      const snap = await readPseudospace();
      if (!Array.isArray(snap.values) || snap.order.length < 2) return false;
      matchesField(snap);
      return true;
    }).toBe(true);
    await page.evaluate(() => {
      const points = (window as any).__landmarksEngine.getScatterPointsInWindow(0, 0, 1e9) as {
        x: number;
        y: number;
      }[];
      const first = points[0]!;
      let last = points[points.length - 1]!;
      let far = 0;
      for (const point of points) {
        const distance = (point.x - first.x) ** 2 + (point.y - first.y) ** 2;
        if (distance > far) {
          far = distance;
          last = point;
        }
      }
      const model = (window as any).__landmarksModel;
      const landmarks = (model.get("landmarks") as { id: string }[]).map((item) => {
        if (item.id === "harness-line") return { ...item, type: "point", vertices: [[first.x, first.y]] };
        if (item.id === "harness-point") return { ...item, type: "point", vertices: [[last.x, last.y]] };
        return item;
      });
      model.set("landmarks", landmarks);
      model.save_changes();
    });
    const rampEnds = () => page.evaluate(() => {
      const points = (window as any).__landmarksEngine.getScatterPointsInWindow(0, 0, 1e9) as {
        x: number;
        y: number;
        color: number[];
      }[];
      const landmarks = (window as any).__landmarksModel.get("landmarks") as {
        id: string;
        vertices: number[][];
      }[];
      const nearest = (id: string) => {
        const geom = landmarks.find((item) => item.id === id);
        const vertices = geom?.vertices ?? [];
        const cx = vertices.reduce((sum, vertex) => sum + vertex[0]!, 0) / vertices.length;
        const cy = vertices.reduce((sum, vertex) => sum + vertex[1]!, 0) / vertices.length;
        let best = points[0]!;
        let bestDistance = Infinity;
        for (const point of points) {
          const distance = (point.x - cx) ** 2 + (point.y - cy) ** 2;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = point;
          }
        }
        return best.color.slice(0, 3);
      };
      return { first: nearest("harness-line"), last: nearest("harness-point") };
    });
    const ramp = PSEUDOSPACE_COLORS.ramp;
    const ends = {
      first: [...ramp[0]!.rgb],
      last: [...ramp[ramp.length - 1]!.rgb],
    };
    await expect.poll(rampEnds).toEqual(ends);
    await expect.poll(async () => {
      const snap = await readPseudospace();
      if (!Array.isArray(snap.values)) return false;
      matchesField(snap);
      return true;
    }).toBe(true);
    await expect.poll(groupLabels).toEqual(["1", "2"]);
    await expect.poll(async () => (await state()).badges).toEqual(["1", "2"]);

    const rowIds = () =>
      page.getByTestId("pseudospace-group").locator("[data-testid^='pseudospace-row-']").evaluateAll((els) =>
        els.map((el) => (el.getAttribute("data-testid") || "").replace("pseudospace-row-", "")),
      );
    const before = await rowIds();
    expect(before).toEqual(["harness-line", "harness-point"]);
    await page.getByTestId(`pseudospace-handle-${before[0]}`).focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(rowIds).toEqual([before[1], before[0]]);
    await expect.poll(groupLabels).toEqual(["1", "2"]);
    await expect.poll(async () => (await state()).badges).toEqual(["1", "2"]);

    const savedViewport = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".landmarks")).toHaveClass(/landmarks--narrow/);
    await expect.poll(groupLabels).toEqual(["1", "2"]);
    for (const selector of [
      "[data-testid='pseudospace-sparkle']",
      "[data-testid='pseudospace-group'] [data-testid^='pseudospace-row-']",
    ]) {
      await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        const panel = el?.closest(".landmarks__layers-panel");
        if (!el || !(panel instanceof HTMLElement)) return;
        const er = el.getBoundingClientRect();
        const pr = panel.getBoundingClientRect();
        if (er.top < pr.top + 4 || er.bottom > pr.bottom - 4) {
          panel.scrollTop += er.top - pr.top - 8;
        }
      }, selector);
      const hit = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return "missing";
        const rect = el.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return "empty";
        if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
          return "offscreen";
        }
        const x = Math.min(window.innerWidth - 1, Math.max(0, rect.left + rect.width / 2));
        const y = Math.min(window.innerHeight - 1, Math.max(0, rect.top + Math.min(rect.height / 2, 12)));
        const top = document.elementFromPoint(x, y);
        const name = top?.className?.toString?.().slice(0, 80) ?? "none";
        return top && el.contains(top) ? "hit" : `covered:${name}`;
      }, selector);
      expect(hit, selector).toBe("hit");
    }
    if (savedViewport) await page.setViewportSize(savedViewport);

    const outside = page.getByTestId("pseudospace-outside");
    await expect(outside).toBeVisible();
    const outsideBox = await outside.boundingBox();
    expect(outsideBox && outsideBox.height).toBeGreaterThan(16);
    await dragHandleTo("harness-point", outside);
    await expect.poll(async () => (await state()).painted).toBe(0);
    await expect.poll(async () => (await readPseudospace()).values ?? null).toBeNull();
    await sparkle.click();
    await expect(sparkle).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await state()).painted).toBe(0);
    await expect.poll(async () => (await readPseudospace()).values ?? null).toBeNull();
    await expect(page.getByTestId("pseudospace-group")).toHaveCount(0);
    expect(await scatterColors()).toEqual(categoryColors);
  });
});
