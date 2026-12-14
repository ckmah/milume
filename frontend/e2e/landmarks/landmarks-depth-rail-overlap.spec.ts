import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";
import { bootLandmarksVolumeHarness, setModel } from "../helpers";

const volumeHarness = process.env.E2E_HARNESS === "landmarks-volume";

function intersects(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  const ix = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return ix > 0 && iy > 0;
}

async function setShellHeight(page: Page, height: number) {
  const body = page.locator(".landmarks__body");
  const handle = page.getByRole("button", { name: "Resize height" });
  const start = await body.boundingBox();
  const grip = await handle.boundingBox();
  if (!start || !grip) throw new Error("shell resize handle missing");
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + (height - start.height), { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await body.boundingBox())?.height ?? 0)).toBe(height);
}

async function assertRailClearOfLayers(page: Page) {
  const panelBox = await page.locator(".landmarks__layers-panel").boundingBox();
  const railBox = await page.getByTestId("depth-rail").boundingBox();
  if (!panelBox || !railBox) return;
  expect(
    intersects(panelBox, railBox),
    `Layers panel ${JSON.stringify(panelBox)} intersects depth rail ${JSON.stringify(railBox)}`,
  ).toBe(false);
}

async function freezeChromeMotion(page: Page) {
  await page.addStyleTag({
    content: `.landmarks__chrome-dock, .landmarks__chrome-depth-rail { transition: none !important; }`,
  });
}

test.describe("depth rail clears the Layers panel", () => {
  test.skip(!volumeHarness, "toy landmarks-volume harness only");

  test(
    "bounding boxes do not intersect when the Layers panel is expanded or collapsed",
    { tag: "@isolated" },
    async ({ page }) => {
      await bootLandmarksVolumeHarness(page);
      await freezeChromeMotion(page);
      await setShellHeight(page, 550);
      await setModel(page, { show_rulers: true });
      await expect(page.locator(".milume-widget.landmarks")).toHaveClass(/landmarks--rulers/);

      const rail = page.getByTestId("depth-rail");
      const panel = page.locator(".landmarks__layers-panel");
      await expect(rail).toBeVisible();
      await expect(panel).toBeVisible();
      const thumb = page.getByRole("slider", { name: "Lower z bound" });
      const thumbBox = await thumb.boundingBox();
      expect(thumbBox?.width ?? 0).toBeGreaterThan(0);
      expect(thumbBox?.height ?? 0).toBeGreaterThan(0);

      await assertRailClearOfLayers(page);
      const panelBox = await panel.boundingBox();
      const railBox = await rail.boundingBox();
      expect(Math.abs((panelBox?.x ?? 0) - (railBox?.x ?? 0))).toBeLessThan(2);

      await page.evaluate(() => {
        const wrap = document.querySelector(".min-h-screen");
        wrap?.classList.remove("dark");
        wrap?.setAttribute("data-theme", "light");
        document.documentElement.classList.remove("dark", "dark-theme");
        document.documentElement.classList.add("light", "light-theme");
      });
      await expect(page.locator(".milume-widget.landmarks")).toHaveClass(/landmarks--light/);
      await assertRailClearOfLayers(page);

      await page.getByRole("button", { name: "Collapse Layers" }).click();
      await assertRailClearOfLayers(page);

      await page.getByRole("button", { name: "Collapse left panel" }).click();
      await expect(page.locator(".landmarks__chrome-dock--left")).toHaveAttribute("data-collapsed", "true");
      await assertRailClearOfLayers(page);
    },
  );

  test(
    "narrow width does not place the depth rail on the Layers panel",
    { tag: "@isolated" },
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await bootLandmarksVolumeHarness(page);
      await setModel(page, { show_rulers: true });
      const root = page.locator(".milume-widget.landmarks");
      await expect(root).toHaveClass(/landmarks--narrow/);
      await expect(page.getByTestId("depth-rail")).toHaveCount(0);
      await expect(page.locator(".landmarks__layers-panel")).toBeVisible();
    },
  );
});
