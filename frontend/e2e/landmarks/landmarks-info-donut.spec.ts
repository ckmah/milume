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

  const caption = page.getByTestId("info-context-row").locator("p").last();
  const firstCell = table.locator("td").first();
  const captionBox = (await caption.boundingBox())!;
  const cellBox = (await firstCell.boundingBox())!;
  const cellPad = await firstCell.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  expect(Math.abs(captionBox.x - (cellBox.x + cellPad))).toBeLessThan(2);

  const rows = table.locator("tbody tr");
  const rowCount = await rows.count();
  expect(rowCount).toBeGreaterThan(1);
  const counts: number[] = [];
  for (let i = 0; i < rowCount; i++) {
    counts.push(Number((await rows.nth(i).locator("td").nth(1).innerText()).replace(/,/g, "")));
  }
  const total = counts.reduce((sum, n) => sum + n, 0);
  expect(total).toBeGreaterThan(0);
  const shareTableBox = (await table.boundingBox())!;
  for (let i = 0; i < rowCount; i++) {
    const track = rows.nth(i).locator('[data-slot="progress-track"]');
    const indicator = rows.nth(i).locator('[data-slot="progress-indicator"]');
    const trackBox = (await track.boundingBox())!;
    const indicatorBox = (await indicator.boundingBox())!;
    expect(trackBox.width).toBeGreaterThan(shareTableBox.width * 0.25);
    expect(indicatorBox.width / trackBox.width).toBeCloseTo(counts[i]! / total, 1);
  }

  const well = page.getByTestId("info-chart-well");
  const tableBox = (await table.boundingBox())!;
  const wellBox = (await well.boundingBox())!;
  expect(tableBox.x).toBeGreaterThanOrEqual(wellBox.x - 1);
  expect(tableBox.y).toBeGreaterThanOrEqual(wellBox.y - 1);
  expect(tableBox.x + tableBox.width).toBeLessThanOrEqual(wellBox.x + wellBox.width + 1);
  expect(tableBox.y + tableBox.height).toBeLessThanOrEqual(wellBox.y + wellBox.height + 1);
});
