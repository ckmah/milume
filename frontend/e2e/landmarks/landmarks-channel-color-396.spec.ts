import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";
import { bootLandmarksVolumeHarness, setModel } from "../helpers";

const volumeHarness = process.env.E2E_HARNESS === "landmarks-volume";

async function openImageChannels(page: Page) {
  const left = page.locator(".landmarks__chrome-dock--left");
  if ((await left.getAttribute("data-collapsed")) === "true") {
    await page.getByRole("button", { name: "Show left panel" }).click();
  }
  const layers = page.getByTestId("panel-section-layers");
  if (await layers.getByRole("button", { name: "Expand Layers" }).count()) {
    await layers.getByRole("button", { name: "Expand Layers" }).click();
  }
  const image = page.getByTestId("layers-image-row");
  if ((await image.getAttribute("aria-expanded")) !== "true") {
    await image.click();
  }
}

test.describe("channel color picker (#396)", () => {
  test.skip(!volumeHarness, "requires the landmarks volume harness");

  test("a swatch recolors that channel from a popover beside the panel", async ({ page }) => {
    await bootLandmarksVolumeHarness(page);
    await setModel(page, {
      _image_visible: true,
      _image_channels: [
        { name: "Channel 0", visible: true, contrast_limits: [0, 48] },
        { name: "PanCK", visible: false, contrast_limits: [0, 48] },
      ],
    });
    await openImageChannels(page);
    const dot = page.getByTestId("channel-color-Channel 0");
    await dot.click();
    const picker = page.getByTestId("channel-color-picker-Channel 0");
    await expect(picker).toBeVisible();
    const [panelBox, widgetBox, pickerBox] = await Promise.all([
      page.locator("[data-shell-panel]").boundingBox(),
      page.locator(".milume-widget.landmarks").boundingBox(),
      picker.boundingBox(),
    ]);
    expect(panelBox && widgetBox && pickerBox).toBeTruthy();
    expect(pickerBox!.x).toBeGreaterThanOrEqual(panelBox!.x + panelBox!.width - 1);
    expect(pickerBox!.y).toBeGreaterThanOrEqual(widgetBox!.y - 1);
    await picker.getByRole("radio", { name: "Red" }).click();
    await expect(picker).toBeHidden();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const rows = (
            window as unknown as {
              __landmarksModel: { get: (key: string) => Array<{ name: string; color?: string; visible?: boolean }> };
            }
          ).__landmarksModel.get("_image_channels");
          return {
            chosen: rows.find((row) => row.name === "Channel 0")?.color ?? null,
            visible: rows.find((row) => row.name === "Channel 0")?.visible ?? null,
            other: rows.find((row) => row.name === "PanCK")?.color ?? null,
          };
        }),
      )
      .toEqual({ chosen: "#ff3b3b", visible: true, other: null });
  });
});
