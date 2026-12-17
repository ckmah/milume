import { expect, type Locator, type Page } from "@playwright/test";

import { test } from "../fixtures";
import { bootLandmarksHarness, setModel, stabilizeUi } from "../helpers";

async function expectSliderTrackAndRange(row: Locator) {
  const paint = await row.locator('[data-slot="slider-track"], [data-slot="slider-range"]').evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return {
        slot: el.getAttribute("data-slot"),
        width: box.width,
        height: box.height,
        background: style.backgroundColor,
      };
    }),
  );
  const track = paint.find((part) => part.slot === "slider-track");
  const range = paint.find((part) => part.slot === "slider-range");
  expect(track).toBeTruthy();
  expect(range).toBeTruthy();
  expect(track!.width).toBeGreaterThan(0);
  expect(track!.height).toBeGreaterThan(0);
  expect(track!.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(range!.width).toBeGreaterThan(0);
  expect(range!.height).toBeGreaterThan(0);
  expect(range!.background).not.toBe("rgba(0, 0, 0, 0)");
}

async function expectSliderRowMidline(row: Locator) {
  const centers = await row.evaluate((el) => {
    const mid = (node: Element | null) => {
      if (!node) return null;
      const box = node.getBoundingClientRect();
      if (box.height <= 0) return null;
      return box.y + box.height / 2;
    };
    return {
      label: mid(el.querySelector('[data-slot="field-label"]')),
      track: mid(el.querySelector('[data-slot="slider-track"]')),
      value: mid(el.querySelector("[data-slider-readout]")),
    };
  });
  expect(centers.label).not.toBeNull();
  expect(centers.track).not.toBeNull();
  expect(centers.value).not.toBeNull();
  expect(Math.abs(centers.label! - centers.track!)).toBeLessThanOrEqual(3);
  expect(Math.abs(centers.value! - centers.track!)).toBeLessThanOrEqual(3);
}

async function openLayers(page: Page) {
  const section = page.getByTestId("panel-section-layers");
  if (await section.getByRole("button", { name: "Expand Layers" }).count()) {
    await section.getByRole("button", { name: "Expand Layers" }).click();
  }
  await expect(page.getByTestId("layers-cells-row")).toBeVisible();
}

test("cells visibility, micrometre diameter, image sliders, and scale bar", async ({ page }) => {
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

  const landmarksHeader = page.getByTestId("panel-section-landmarks");
  if (await landmarksHeader.getByRole("button", { name: "Expand Landmarks" }).count()) {
    await landmarksHeader.getByRole("button", { name: "Expand Landmarks" }).click();
  }
  const selectionMenu = page.getByTestId("landmark-row").first().getByRole("button", { name: "Layer actions" });
  const dock = page.locator(".landmarks__chrome-dock--left");
  const [selectionMenuBox, dockBox] = await Promise.all([
    selectionMenu.boundingBox(),
    dock.boundingBox(),
  ]);
  expect(selectionMenuBox && dockBox).toBeTruthy();
  expect(dockBox!.x + dockBox!.width - (selectionMenuBox!.x + selectionMenuBox!.width)).toBeLessThan(24);

  await openLayers(page);

  const toggle = page.getByTestId("layer-toggle-cells");
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  const size = page.getByTestId("layer-cells-point-size");
  await expectSliderRowMidline(size);
  const readout = size.locator("[data-slider-readout]");
  await expect(readout).toHaveText("8.0 µm");
  await expect(size.getByRole("slider")).toBeEnabled();
  expect(await readout.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");
  const opacity = page.getByTestId("layer-cells-opacity");
  await expect(opacity).toBeVisible();
  await expectSliderRowMidline(opacity);
  await expectSliderTrackAndRange(size);
  await expectSliderTrackAndRange(opacity);
  await page.getByRole("button", { name: "Switch to light" }).click();
  await expectSliderTrackAndRange(size);
  await expectSliderTrackAndRange(opacity);
  await page.getByRole("button", { name: "Switch to dark" }).click();

  const before = await page.evaluate(() => (window as any).__landmarksModel.get("point_size"));
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(size.getByRole("slider")).toBeDisabled();
  expect(await readout.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(153, 153, 153)");
  await expect.poll(async () => page.evaluate(() => (window as any).__landmarksEngine.getLayerIds() as string[])).not.toContain("landmarks-points");
  expect(await page.evaluate(() => (window as any).__landmarksModel.get("point_size"))).toBe(before);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(size.locator("[data-slider-readout]")).toHaveText("8.0 µm");
  expect(await page.evaluate(() => (window as any).__landmarksModel.get("point_size"))).toBe(before);
  await expect.poll(async () => page.evaluate(() => (window as any).__landmarksEngine.getLayerIds() as string[])).toContain("landmarks-points");

  const imageRow = page.getByTestId("layers-image-row");
  if ((await imageRow.getAttribute("aria-expanded")) !== "true") await imageRow.click();
  await expect(page.locator(".landmarks__layers-panel").getByText("Channels", { exact: true })).toHaveCount(0);
  await expect(page.getByTestId("layer-image-opacity")).toBeVisible();
  await expect(page.getByTestId("layer-image-contrast")).toBeVisible();
  await expect(page.locator('[data-slot="field-label"]').filter({ hasText: "DAPI contrast" })).toBeVisible();
  await expect(page.locator('[data-slot="field-label"]').filter({ hasText: "Opacity" }).last()).toBeVisible();

  const scale = page.getByTestId("map-scale-bar");
  const plot = page.locator(".landmarks__plot");
  const footer = page.getByTestId("panel-footer");
  const minimap = footer.getByTestId("landmarks-minimap");
  await expect(page.locator("[data-shell-panel]")).toHaveAttribute("data-collapsed", "false");
  await expect(scale).toBeVisible();
  await expect(footer).toBeVisible();
  await expect(minimap).toBeVisible();
  await expect(scale).toContainText(/\d+(?:\.\d+)? µm/);
  const rule = scale.locator(".landmarks-scale-bar__rule");
  const rulePaint = await rule.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      height: cs.height,
      left: cs.borderLeftWidth,
      right: cs.borderRightWidth,
      fill: cs.backgroundColor,
    };
  });
  expect(rulePaint.height).toBe("4px");
  expect(rulePaint.left).toBe("0px");
  expect(rulePaint.right).toBe("0px");
  expect(rulePaint.fill).toBe("rgb(255, 255, 255)");
  const [scaleBox, miniBox, footerBox, plotBox] = await Promise.all([
    scale.boundingBox(),
    minimap.boundingBox(),
    footer.boundingBox(),
    plot.boundingBox(),
  ]);
  expect(scaleBox && miniBox && footerBox && plotBox).toBeTruthy();
  const separated = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number },
  ) =>
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y;
  expect(separated(scaleBox!, miniBox!)).toBe(true);
  expect(separated(scaleBox!, footerBox!)).toBe(true);
  expect(miniBox!.x).toBeGreaterThanOrEqual(footerBox!.x - 1);
  expect(miniBox!.y).toBeGreaterThanOrEqual(footerBox!.y - 1);
  expect(miniBox!.x + miniBox!.width).toBeLessThanOrEqual(footerBox!.x + footerBox!.width + 1);
  expect(miniBox!.y + miniBox!.height).toBeLessThanOrEqual(footerBox!.y + footerBox!.height + 1);
  expect(footerBox!.x + footerBox!.width).toBeLessThanOrEqual(plotBox!.x + 1);
  const rightGap = plotBox!.x + plotBox!.width - (scaleBox!.x + scaleBox!.width);
  const bottomGap = plotBox!.y + plotBox!.height - (scaleBox!.y + scaleBox!.height);
  expect(rightGap).toBeGreaterThanOrEqual(0);
  expect(rightGap).toBeLessThan(16);
  expect(bottomGap).toBeGreaterThanOrEqual(0);
  expect(bottomGap).toBeLessThan(16);
  await setModel(page, { _um_per_unit: 1_000_000 });
  await expect(scale).toContainText(/\d+(?:\.\d+)? mm/);
  await setModel(page, { _um_per_unit: 0 });
  await expect(scale).toContainText(/\d+(?:\.\d+)? px/);

  const contrastRow = page.getByTestId("layer-image-contrast");
  await expectSliderRowMidline(contrastRow);
  await expectSliderRowMidline(page.getByTestId("layer-image-opacity"));
  const [captionBox, trackBox, readoutBox] = await Promise.all([
    contrastRow.locator('[data-slot="field-label"]').boundingBox(),
    contrastRow.locator('[data-slot="slider"]').boundingBox(),
    contrastRow.locator("[data-slider-readout]").boundingBox(),
  ]);
  expect(captionBox && trackBox && readoutBox).toBeTruthy();
  expect(captionBox!.x).toBeLessThan(trackBox!.x);
  expect(trackBox!.x).toBeLessThan(readoutBox!.x);
  expect(Math.abs(captionBox!.y - trackBox!.y)).toBeLessThan(8);

  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await page.getByRole("tab", { name: "cat" }).click();
  await page.getByRole("button", { name: "Expand region" }).click();
  await expect(page.getByTestId("category-row")).toHaveCount(3);
  const regionItem = page.locator("[data-slot='accordion-item']").filter({
    has: page.getByRole("button", { name: /region/ }),
  });
  await expect(regionItem.locator(".landmarks-layer-label")).toHaveCount(4);
});

test("image layer sliders are independent and long labels truncate", async ({ page }) => {
  await bootLandmarksHarness(page);
  const longName = "Immunofluorescence_channel_alpha";
  await setModel(page, {
    volume: {
      image_url: "fixture://dapi",
      contrast_limits: [0, 255],
      channels: [
        { name: "DAPI", visible: true, contrast_limits: [10, 200], alpha: 0.4 },
        { name: "PanCK", visible: true, contrast_limits: [20, 180], alpha: 0.7 },
        { name: longName, visible: true, contrast_limits: [0, 255], alpha: 0.5 },
      ],
    },
    _image_channels: [
      { name: "DAPI", visible: true, contrast_limits: [10, 200], alpha: 0.4 },
      { name: "PanCK", visible: true, contrast_limits: [20, 180], alpha: 0.7 },
      { name: longName, visible: true, contrast_limits: [0, 255], alpha: 0.5 },
    ],
    _image_visible: true,
    _image_alpha: 0.55,
  });
  await stabilizeUi(page);
  await openLayers(page);
  const imageRow = page.getByTestId("layers-image-row");
  if ((await imageRow.getAttribute("aria-expanded")) !== "true") await imageRow.click();
  await expect(page.locator(".landmarks__layers-panel").getByText("Channels", { exact: true })).toHaveCount(0);

  const dapiOpacity = page.getByTestId("layer-channel-opacity-DAPI").getByRole("slider");
  await dapiOpacity.focus();
  await dapiOpacity.press("End");
  const dapiContrast = page.getByRole("slider", { name: "DAPI contrast, maximum" });
  await dapiContrast.focus();
  await dapiContrast.press("ArrowLeft");

  await expect.poll(async () =>
    page.evaluate(() => {
      const rows = (window as any).__landmarksModel.get("_image_channels") as Array<{
        name: string;
        alpha?: number;
        contrast_limits: [number, number];
      }>;
      const byName = Object.fromEntries(rows.map((row) => [row.name, row]));
      return {
        dapiAlpha: byName.DAPI?.alpha,
        dapiHi: byName.DAPI?.contrast_limits?.[1],
        panckAlpha: byName.PanCK?.alpha,
        panckHi: byName.PanCK?.contrast_limits?.[1],
      };
    }),
  ).toEqual({ dapiAlpha: 1, dapiHi: 199, panckAlpha: 0.7, panckHi: 180 });

  const caption = page.locator('[data-slot="field-label"]', { hasText: `${longName} contrast` });
  await caption.scrollIntoViewIfNeeded();
  await expect(caption).toHaveAttribute("title", `${longName} contrast`);
  const truncated = await caption.evaluate((el) => {
    const style = getComputedStyle(el);
    return style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 0.5;
  });
  expect(truncated).toBe(true);
});
