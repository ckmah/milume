import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";

import { bootLandmarksHarness, stabilizeUi, waitForEngine } from "../helpers";

async function loadNicheFixture(page: Page) {
  await page.evaluate(async () => {
    const res = await fetch("/squidpy-niche-fixture.json");
    if (!res.ok) throw new Error(`fixture ${res.status}`);
    const patch = (await res.json()) as Record<string, unknown>;
    const model = (window as any).__landmarksModel;
    for (const [k, v] of Object.entries(patch)) model.set(k, v);
    model.save_changes();
  });
  await waitForEngine(page, 150);
  await stabilizeUi(page);
}

test("Info category composition is a table of Progress bars inside the chart well", async ({
  page,
}) => {
  await bootLandmarksHarness(page);
  await loadNicheFixture(page);
  const right = page.locator(".landmarks__chrome-dock--right");
  if ((await right.getAttribute("data-collapsed")) === "true") {
    await page.getByRole("button", { name: "Show left panel" }).click();
  }
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await page.getByTestId("explore-color-by").getByRole("tab", { name: "cat" }).click();
  await expect(page.getByTestId("explore-coloring-by")).toContainText("nhood_niche_res=0.5");
  await page.getByRole("tab", { name: "Info", exact: true }).click();

  const table = page.getByTestId("info-stacked-bar");
  await expect(table).toBeVisible();
  await expect(table).toHaveJSProperty("tagName", "TABLE");
  await expect(table.getByRole("progressbar").first()).toBeVisible();
  await expect(page.getByTestId("info-donut")).toHaveCount(0);

  const well = page.getByTestId("info-chart-well");
  const tableBox = (await table.boundingBox())!;
  const wellBox = (await well.boundingBox())!;
  expect(tableBox.x).toBeGreaterThanOrEqual(wellBox.x - 1);
  expect(tableBox.y).toBeGreaterThanOrEqual(wellBox.y - 1);
  expect(tableBox.x + tableBox.width).toBeLessThanOrEqual(wellBox.x + wellBox.width + 1);
  expect(tableBox.y + tableBox.height).toBeLessThanOrEqual(wellBox.y + wellBox.height + 1);
});
