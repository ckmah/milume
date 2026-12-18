import { expect } from "@playwright/test";

import { test } from "../fixtures";
import {
  bootLandmarksHarness,
  bootLandmarksVolumeHarness,
  getModel,
  setModel,
  waitForEngine,
} from "../helpers";

const volumeHarness = process.env.E2E_HARNESS === "landmarks-volume";

test.describe("headless state sync", () => {
  test("panel tab syncs both ways", async ({ page }) => {
    await bootLandmarksHarness(page);
    await setModel(page, { _shell_tab: "explore" });
    await expect(page.getByRole("tab", { name: "Explore", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.getByRole("tab", { name: "Info", exact: true }).click();
    await expect.poll(async () => getModel(page, "_shell_tab")).toBe("info");
  });

  test("2D camera syncs both ways", async ({ page }) => {
    await bootLandmarksHarness(page);
    await waitForEngine(page);
    const before = (await page.evaluate(() =>
      (window as any).__landmarksEngine.getViewState(),
    )) as { target: number[]; zoom: number };
    await setModel(page, {
      _map_camera: { target: [before.target[0] + 12, before.target[1] - 8], zoom: before.zoom + 0.4 },
    });
    await expect
      .poll(async () =>
        page.evaluate(() => (window as any).__landmarksEngine.getViewState().zoom as number),
      )
      .toBeGreaterThan(before.zoom + 0.2);
    await page.evaluate(() => (window as any).__landmarksEngine.zoomBy(0.3, { animate: false }));
    await expect
      .poll(async () => {
        const camera = (await getModel(page, "_map_camera")) as { zoom?: number } | null;
        return camera?.zoom ?? 0;
      })
      .toBeGreaterThan(before.zoom + 0.2);
  });

  test("inspect 3D preset, mode, and gamma sync both ways", async ({ page }) => {
    test.skip(!volumeHarness, "requires the landmarks volume harness");
    await bootLandmarksVolumeHarness(page);
    await waitForEngine(page);
    const [x, y] = (await page.evaluate(
      () => (window as any).__landmarksEngine.getViewState().target,
    )) as number[];
    await setModel(page, { inspect_cx: x, inspect_cy: y, inspect_open: true, _shell_tab: "inspect" });
    await expect(page.getByRole("tab", { name: "Inspect", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const cube = page.getByRole("dialog", { name: "Cube" }).locator(".volume-cube__view");
    await expect(cube).toHaveAttribute("data-settled", "true", { timeout: 30_000 });
    await setModel(page, { _inspect_preset: "iso", _inspect_mode: "mip", _inspect_gamma: 1.5 });
    const bar = page.getByTestId("context-inspect-toolbar");
    await expect(bar.getByRole("radio", { name: "Oblique view" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(cube).toHaveAttribute("data-image-mode", "mip");
    await expect(cube).toHaveAttribute("data-image-gamma", "1.5");
    await expect
      .poll(async () => Number(await cube.getAttribute("data-pitch")))
      .toBeGreaterThan(20);
    const live = (await getModel(page, "_inspect_camera")) as {
      rotation_x: number;
      rotation_orbit: number;
      zoom: number;
      target: number[];
    };
    await setModel(page, {
      _inspect_preset: null,
      _inspect_camera: { ...live, rotation_x: 20, rotation_orbit: 30 },
    });
    await expect.poll(async () => Number(await cube.getAttribute("data-pitch"))).toBe(20);
    await bar.getByRole("radio", { name: "Top view" }).click();
    await expect.poll(async () => getModel(page, "_inspect_preset")).toBe("top");
    await expect
      .poll(async () => {
        const camera = (await getModel(page, "_inspect_camera")) as { rotation_x?: number } | null;
        return camera?.rotation_x ?? 0;
      })
      .toBeGreaterThan(80);
  });
});
