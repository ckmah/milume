import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";
import { bootLandmarksHarness, setModel, stabilizeUi } from "../helpers";

async function openLayers(page: Page) {
  const section = page.getByTestId("panel-section-layers");
  if (await section.getByRole("button", { name: "Expand Layers" }).count()) {
    await section.getByRole("button", { name: "Expand Layers" }).click();
  }
  await expect(page.getByTestId("layers-cells-row")).toBeVisible();
}

test("layers panel shows cells switch, stock sliders, and image contrast", async ({ page }) => {
  await bootLandmarksHarness(page);
  await setModel(page, {
    point_size: 4,
    _um_per_unit: 1,
    _cells_visible: true,
    _cells_opacity: 0.8,
    volume: {
      image_url: "fixture://dapi",
      contrast_limits: [0, 255],
      channels: [{ name: "DAPI", visible: true, contrast_limits: [12, 180] }],
    },
    _image_channels: [{ name: "DAPI", visible: true, contrast_limits: [12, 180] }],
    _image_visible: true,
    _image_alpha: 0.55,
  });
  await stabilizeUi(page);
  await openLayers(page);

  const toggle = page.getByTestId("layer-toggle-cells");
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  const size = page.getByTestId("layer-cells-point-size");
  await expect(size.getByRole("slider")).toBeEnabled();
  await expect(size.locator("[data-slider-readout]")).toHaveText("8.0 µm");
  await expect(page.getByTestId("layer-cells-opacity")).toBeVisible();

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(size.getByRole("slider")).toBeDisabled();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(size.locator("[data-slider-readout]")).toHaveText("8.0 µm");

  const imageRow = page.getByTestId("layers-image-row");
  if ((await imageRow.getAttribute("aria-expanded")) !== "true") await imageRow.click();
  await expect(page.getByTestId("layer-image-opacity")).toBeVisible();
  await expect(page.getByTestId("layer-image-contrast")).toBeVisible();
  await expect(page.getByText("DAPI contrast")).toBeVisible();
});
