import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";
import { bootLandmarksVolumeHarness, canvasBox, getModel, setModel } from "../helpers";

const host = (page: Page) => page.locator(".landmarks__plot-host").first();

/** Frame the view so its shorter side spans `span` µm around (x, y). */
async function viewSpan(page: Page, span: number, x = 420, y = 430) {
  await page.evaluate(
    ([s, cx, cy]) => {
      const c = document.querySelector("canvas.landmarks__webgl") as HTMLCanvasElement;
      const zoom = Math.log2(Math.min(c.clientWidth, c.clientHeight) / s!);
      (window as any).__landmarksEngine.setViewState({ target: [cx, cy, 0], zoom });
    },
    [span, x, y],
  );
}

const bricks = (page: Page) =>
  page.evaluate(() => (window as any).__landmarksEngine.getBrickStats() as { wanted: number; ready: number; loading: number });
const brickLayers = (page: Page) =>
  page.evaluate(() => ((window as any).__landmarksEngine.getLayerIds() as string[]).filter((id) => id.startsWith("brick-")).length);
/** Live textures, texture views and vertex arrays (luma counts samplers it has already deleted, so not those). */
const textures = (page: Page) =>
  page.evaluate(() => {
    const counts = (window as any).__landmarksEngine.gpuResourceCounts() as Record<string, number>;
    return ["Textures Active", "TextureViews Active", "VertexArrays Active"].reduce((n, k) => n + (counts[k] ?? 0), 0);
  });

test.describe("Unified map and volume view", () => {
  test.skip(process.env.E2E_HARNESS !== "landmarks-volume", "the unified view is on in the volume harness");
  test.beforeEach(async ({ page }) => bootLandmarksVolumeHarness(page));

  test("zooming back in uploads the resident bricks again", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && /BrickXR3DLayer/.test(m.text()) && errors.push(m.text()));
    for (const span of [200, 1400, 200]) {
      await viewSpan(page, span);
      await expect.poll(async () => (await bricks(page)).loading).toBe(0);
    }
    await expect.poll(() => brickLayers(page)).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test("zooming in streams bricks over the map; zooming out drops them and frees their textures", async ({ page }) => {
    await viewSpan(page, 1400, 375, 375);
    await expect(host(page)).toHaveAttribute("data-bricks-wanted", "0");
    await expect.poll(() => textures(page)).toBeGreaterThan(0);
    const baseline = await textures(page);

    await viewSpan(page, 350);
    await expect.poll(async () => (await bricks(page)).wanted).toBeGreaterThan(0);
    await expect.poll(async () => {
      const s = await bricks(page);
      return s.ready === s.wanted && s.loading === 0;
    }).toBe(true);
    const { wanted } = await bricks(page);
    await expect.poll(() => brickLayers(page)).toBe(wanted);
    await expect(host(page)).toHaveAttribute("data-bricks-ready", String(wanted));
    expect(await textures(page)).toBeGreaterThan(baseline);

    await viewSpan(page, 1400, 375, 375);
    await expect(host(page)).toHaveAttribute("data-bricks-wanted", "0");
    await expect.poll(() => brickLayers(page)).toBe(0);
    await expect.poll(() => textures(page)).toBe(baseline);
  });

  test("wheeling in leans the map to iso with the point under the cursor held still", async ({ page }) => {
    await viewSpan(page, 900, 375, 375);
    await expect(host(page)).toHaveAttribute("data-camera-pitch", "0");
    const box = (await page.locator("canvas.landmarks__webgl").first().boundingBox())!;
    const [cx, cy] = [Math.round(box.x + box.width * 0.62), Math.round(box.y + box.height * 0.4)];
    const [px, py] = [cx - box.x, cy - box.y];
    await page.mouse.move(cx, cy);
    const at = (anchor?: [number, number]) =>
      page.evaluate(
        ([x, y, a]) => {
          const eng = (window as any).__landmarksEngine;
          const host = document.querySelector(".landmarks__plot-host") as HTMLElement;
          return {
            point: eng.mapPointAt(x, y) as [number, number],
            anchorPx: a ? (eng.pixelOf(a[0], a[1]) as [number, number]) : null,
            zoom: eng.getViewState().zoom as number,
            pitch: Number(host.dataset.cameraPitch),
            ready: eng.getBrickStats().ready as number,
            drawn: (eng.getLayerIds() as string[]).filter((id) => id.startsWith("brick-")).length,
          };
        },
        [px, py, anchor ?? null] as const,
      );
    const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const start = await at();
    let prev = start;
    let sawReady = false;
    for (let i = 0; i < 40 && prev.pitch < 35; i++) {
      await page.mouse.wheel(0, -60);
      await frame();
      const now = await at(start.point);
      expect(now.pitch, "pitch only grows while zooming in").toBeGreaterThanOrEqual(prev.pitch);
      const drift = Math.hypot(now.anchorPx![0] - px, now.anchorPx![1] - py);
      expect(drift, `cursor anchor drift at pitch ${now.pitch}`).toBeLessThan(1);
      if (sawReady) expect(now.drawn, "bricks never blink out once some are ready").toBeGreaterThan(0);
      sawReady ||= now.ready > 0;
      prev = now;
    }
    expect(prev.pitch).toBe(35);
    expect(sawReady).toBe(true);

    await viewSpan(page, 1400, 375, 375);
    await expect(host(page)).toHaveAttribute("data-camera-pitch", "0");
  });

  test("dragging at iso keeps the grabbed map point under the cursor", async ({ page }) => {
    await viewSpan(page, 250);
    await expect(host(page)).toHaveAttribute("data-camera-pitch", "35");
    const box = (await page.locator("canvas.landmarks__webgl").first().boundingBox())!;
    const [cx, cy] = [Math.round(box.x + box.width * 0.5), Math.round(box.y + box.height * 0.5)];
    await page.locator("canvas.landmarks__webgl").first().focus();
    await page.keyboard.down(" ");
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    // Past the pan recognizer's threshold first: the pan holds the point under the cursor from there on.
    await page.mouse.move(cx + 30, cy + 15, { steps: 4 });
    const grabbed = await page.evaluate(([x, y]) => (window as any).__landmarksEngine.mapPointAt(x, y), [
      cx + 30 - box.x,
      cy + 15 - box.y,
    ]);
    await page.mouse.move(cx + 110, cy + 55, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up(" ");
    const px = await page.evaluate(([x, y]) => (window as any).__landmarksEngine.pixelOf(x, y), grabbed);
    expect(Math.hypot(px[0] - (cx + 110 - box.x), px[1] - (cy + 55 - box.y))).toBeLessThan(1);
  });

  test("the old Inspect mode keeps the map flat and brick-free", async ({ page }) => {
    await viewSpan(page, 250);
    await expect(host(page)).toHaveAttribute("data-camera-pitch", "35");
    await page.getByRole("radio", { name: "Inspect", exact: true }).click();
    await expect(host(page)).toHaveAttribute("data-camera-pitch", "0");
    await expect(host(page)).toHaveAttribute("data-bricks-wanted", "0");
  });

  test("the 2D/3D button tilts and flattens the view; depth opens on demand", async ({ page }) => {
    await viewSpan(page, 900, 375, 375);
    const toggle = page.getByTestId("tilt-toggle");
    await toggle.click();
    await expect(toggle).toHaveText("2D");
    await expect(host(page)).not.toHaveAttribute("data-camera-pitch", "0");
    await toggle.click();
    await expect(toggle).toHaveText("3D");
    await expect(host(page)).toHaveAttribute("data-camera-pitch", "0");

    await expect(page.getByTestId("depth-rail")).toHaveCount(0);
    await page.getByTestId("depth-chip").click();
    await expect(page.getByRole("slider", { name: "Lower z bound" })).toBeVisible();
    await page.getByRole("slider", { name: "Lower z bound" }).focus();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("depth-rail")).toHaveCount(0);
    await expect(page.getByTestId("depth-chip")).toBeFocused();
  });

  test("the panel rests closed and opens over the plot from the rail", async ({ page }) => {
    const panel = page.locator("[data-shell-panel]");
    const layers = page.getByTestId("drawer-layers");
    await expect(panel).toHaveAttribute("data-collapsed", "true");
    await expect(page.getByTestId("plot-overview")).toBeAttached();
    const width = (await host(page).boundingBox())!.width;

    await layers.click();
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await expect(layers).toHaveAttribute("aria-pressed", "true");
    expect((await host(page).boundingBox())!.width).toBe(width);

    await layers.focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveAttribute("data-collapsed", "true");
  });

  test("the top bar offers the active tool's options", async ({ page }) => {
    const bar = page.getByTestId("tool-bar");
    await expect(bar).toHaveCount(0);

    await page.getByRole("button", { name: /Right-click for landmark menu/ }).click();
    await bar.getByRole("button", { name: "Point" }).click();
    await expect(page.getByRole("button", { name: /^Point\./ })).toBeVisible();

    await page.getByRole("radio", { name: "Probe", exact: true }).click();
    const radius = bar.getByRole("slider", { name: "Probe radius" });
    await radius.focus();
    await page.keyboard.press("ArrowRight");
    await expect(bar).toContainText("25 µm");
  });

  test("the Cells page lists each category once, with its share of the cells", async ({ page }) => {
    await page.getByTestId("drawer-explore").click();
    await expect(page.getByTestId("panel-title")).toHaveText("Cells");
    await expect(page.getByRole("tab")).toHaveCount(0);

    const rows = page.getByTestId("category-share-row");
    await expect(rows.first()).toContainText("%");
    const names = await rows.allInnerTexts();
    expect(new Set(names).size).toBe(names.length);
    await expect(page.getByTestId("info-context-row")).toHaveText(/^All [\d,]+ cells$/);
    await expect(rows.first().locator("[title$=' cells']")).toHaveCount(1);

    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(page.locator("[data-shell-panel]")).toHaveAttribute("data-collapsed", "true");
  });

  test("one pointer pans, moves a landmark, and drags the selected one's points", async ({ page }) => {
    const rail = page.getByTestId("landmarks-rail");
    for (const name of ["Move", "Node"]) await expect(rail.getByRole("radio", { name, exact: true })).toHaveCount(0);
    await expect(rail.getByRole("button", { name: /Lasso/ })).toHaveCount(0);
    await expect(rail.getByTestId("toggle-minimise-panels")).toHaveCount(0);

    // A flat view 600 µm across, so screen and map differ only by scale.
    await viewSpan(page, 600);
    const square: [number, number][] = [[370, 380], [470, 380], [470, 480], [370, 480]];
    await setModel(page, {
      landmarks: [{ uid: "u1", id: "a", type: "shape", vertices: square, tension: 0 }],
      selected_kind: "",
      selected_index: -1,
    });
    const box = await canvasBox(page);
    const scale = Math.min(box.width, box.height) / 600;
    // Pointer events read the drawn viewport, which follows the view state a frame later.
    await expect
      .poll(() => page.evaluate(([w, h]) => (window as any).__landmarksEngine.mapPointAt(w! / 2, h! / 2), [box.width, box.height]))
      .toEqual([expect.closeTo(420, 0), expect.closeTo(430, 0)]);
    const at = (x: number, y: number) => [box.x + box.width / 2 + (x - 420) * scale, box.y + box.height / 2 + (y - 430) * scale] as const;
    const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.mouse.up();
    };
    const vertices = async () => ((await getModel(page, "landmarks")) as { vertices: number[][] }[])[0]!.vertices;
    const target = () => page.evaluate(() => (window as any).__landmarksEngine.getViewState().target as number[]);

    // Inside the shape: it is selected and moves; the map stays.
    const before = await target();
    await drag(at(420, 430), at(450, 430));
    await expect.poll(async () => (await vertices())[0]![0]).toBeGreaterThan(390);
    expect(await target()).toEqual(before);

    // On a point of the selected shape: only that point moves.
    const moved = await vertices();
    await drag(at(moved[0]![0]!, moved[0]![1]!), at(moved[0]![0]! - 40, moved[0]![1]! - 30));
    await expect.poll(async () => (await vertices())[0]![0]).toBeLessThan(moved[0]![0]! - 20);
    expect((await vertices())[2]).toEqual(moved[2]);

    // Empty map: a drag pans and leaves the shape where it is.
    const shape = await vertices();
    await drag(at(250, 300), at(300, 300));
    await expect.poll(async () => (await target())[0]).toBeLessThan(before[0]! - 20);
    expect(await vertices()).toEqual(shape);
  });

  test("a Layers section opens without closing or moving the ones above it", async ({ page }) => {
    await page.getByTestId("drawer-layers").click();
    const header = (name: string) => page.getByRole("button", { name: new RegExp(`(Expand|Collapse) ${name}`) });
    const top = async (name: string) => (await header(name).boundingBox())!.y;
    const before = [await top("Neighborhoods"), await top("Landmarks")];

    await header("Display").click();
    await expect(page.getByRole("button", { name: "Collapse Landmarks" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Collapse Display" })).toBeVisible();
    expect([await top("Neighborhoods"), await top("Landmarks")]).toEqual(before);
  });

  test("zooming into 3D draws cells as shapes; zooming out goes back to discs", async ({ page }) => {
    await viewSpan(page, 200);
    await expect(host(page)).toHaveAttribute("data-cell-shapes", "true");
    await viewSpan(page, 1400);
    await expect(host(page)).toHaveAttribute("data-cell-shapes", "false");
  });

  test("in 3D, presets and Shift-drag turn the view, and reset puts north back up", async ({ page }) => {
    await viewSpan(page, 200);
    const angle = () =>
      page.evaluate(() => {
        const v = (window as any).__landmarksEngine.getViewState();
        return { pitch: -90 - v.rotationX, orbit: v.rotationOrbit };
      });
    const zArm = () => page.locator('[data-axis="Z"] line').getAttribute("y2").then(Number);
    await page.getByRole("button", { name: "Side" }).click();
    await expect.poll(zArm).toBeLessThan(-10);
    await expect.poll(async () => (await angle()).pitch).toBe(60);
    await page.getByRole("button", { name: "Top" }).click();
    await expect.poll(async () => (await angle()).pitch).toBe(0);
    await expect(page.locator('[data-axis="Z"]')).toBeHidden();
    await page.getByRole("button", { name: "Iso" }).click();
    await expect.poll(angle).toEqual({ pitch: 35, orbit: 45 });

    const box = await canvasBox(page);
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const target = () => page.evaluate(() => (window as any).__landmarksEngine.getViewState().target as number[]);
    const before = await target();
    await page.keyboard.down("Shift");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 100, y, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect.poll(async () => (await angle()).orbit).toBeGreaterThan(70);
    expect(await target()).toEqual(before);

    await page.getByRole("button", { name: /Reset view/ }).click();
    await expect.poll(async () => (await angle()).orbit).toBe(0);
  });

  test("x cut removes part of the volume", async ({ page }) => {
    await viewSpan(page, 200);
    await expect.poll(() => brickLayers(page)).toBeGreaterThan(0);
    await expect.poll(async () => (await bricks(page)).loading).toBe(0);
    const all = await brickLayers(page);

    // A cut that keeps only the far left of the volume leaves no brick in view.
    const full = (await getModel(page, "volume_cut")) as number[];
    await setModel(page, { volume_cut: [full[0]!, full[0]! + 10, full[2]!, full[3]!, full[4]!, full[5]!] });
    await expect.poll(() => brickLayers(page)).toBe(0);
    await setModel(page, { volume_cut: full });
    await expect.poll(() => brickLayers(page)).toBe(all);
  });

  test("ranges slide whole, stop at the ends, and Focused shrinks them", async ({ page }) => {
    await viewSpan(page, 200);
    await expect.poll(() => brickLayers(page)).toBeGreaterThan(0);
    await page.getByTestId("depth-chip").click();
    const cut = async () => (await getModel(page, "volume_cut")) as number[];
    const full = await cut();
    const width = async () => {
      const c = await cut();
      return c[1]! - c[0]!;
    };

    const upper = page.getByRole("slider", { name: "Upper x bound" });
    const lower = page.getByRole("slider", { name: "Lower x bound" });
    await upper.focus();
    await page.keyboard.press("Home");
    // The upper thumb stops 5 µm above the lower one, which stays.
    await expect.poll(width).toBe(5);
    expect((await cut())[0]).toBe(full[0]);

    await page.getByRole("button", { name: "All", exact: true }).click();
    await lower.focus();
    await page.keyboard.press("PageUp");
    const kept = await width();
    const grab = (await page.getByTestId("range-grab-x").boundingBox())!;
    const [x, y] = [grab.x + grab.width / 2, grab.y + grab.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 600, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await cut())[0]).toBe(full[0]);
    expect(await width()).toBe(kept);

    await page.getByRole("button", { name: "Focused" }).click();
    await expect.poll(width).toBeLessThan(full[1]! - full[0]!);
    const focused = await cut();
    expect(focused[3]! - focused[2]!).toBeCloseTo(focused[1]! - focused[0]!, 3);

    const drawn = () => page.locator("canvas.landmarks__webgl").screenshot();
    const sliced = await drawn();
    await page.getByRole("switch", { name: "Centroid" }).click();
    await expect.poll(async () => (await drawn()).equals(sliced)).toBe(false);
  });

  test("gamma, max intensity and opacity change how the volume draws", async ({ page }) => {
    await viewSpan(page, 200);
    await expect.poll(() => brickLayers(page)).toBeGreaterThan(0);
    await expect.poll(async () => (await bricks(page)).loading).toBe(0);
    await page.getByTestId("drawer-layers").click();
    await page.getByRole("button", { name: "Expand Display" }).click();
    await page.getByRole("button", { name: "Image layer" }).click();
    const panel = page.locator("[data-shell-panel]");
    await expect(panel.getByRole("slider", { name: "Gamma" })).toBeVisible();

    const drawn = () => page.locator("canvas.landmarks__webgl").screenshot();
    for (const change of [{ _image_mip: true }, { _inspect_gamma: 2.5 }, { _image_alpha: 0.1 }]) {
      const before = await drawn();
      await setModel(page, change);
      await expect.poll(async () => (await drawn()).equals(before)).toBe(false);
    }
  });

  test("a volume that will not open says so", async ({ page }) => {
    const volume = (await getModel(page, "volume")) as Record<string, unknown>;
    await setModel(page, { volume: { ...volume, image_url: "images/nothing_here/" } });
    await viewSpan(page, 200);
    await expect(page.getByRole("status").filter({ hasText: "volume did not open" })).toBeVisible();
  });
});
