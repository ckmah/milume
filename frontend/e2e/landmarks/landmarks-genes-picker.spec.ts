import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";

import { bootLandmarksHarness, getModel } from "../helpers";

// #252: Escape in the Explore genes picker must never drop the picked genes.

const controls = (page: Page) => page.getByTestId("explore-color-controls");
const input = (page: Page) => controls(page).locator('[data-slot="combobox-chip-input"]');
const chips = (page: Page) => controls(page).locator('[data-slot="combobox-chip"]');

async function openGenesTab(page: Page) {
  const right = page.locator(".landmarks__chrome-dock--right");
  if ((await right.getAttribute("data-collapsed")) === "true") {
    await page.getByRole("button", { name: "Show left panel" }).click();
  }
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await page.getByTestId("explore-color-by").getByRole("tab", { name: "genes" }).click();
}

async function catalog(page: Page) {
  return page.evaluate(() =>
    (
      ((window as any).__landmarksModel.get("_color_options") as { genes?: { name: string }[] }).genes ??
      []
    ).map((g) => g.name),
  );
}

async function pickGenes(page: Page, names: string[]) {
  for (const name of names) {
    await input(page).click();
    await page.keyboard.type(name);
    await page.getByRole("option", { name, exact: true }).click();
  }
  await expect.poll(() => getModel(page, "active_genes")).toEqual(names);
  await expect(chips(page)).toHaveCount(names.length);
}

test.describe("Landmarks genes picker", () => {
  test("Escape keeps picked genes; chip remove and × still clear", async ({ page }) => {
    await bootLandmarksHarness(page);
    await openGenesTab(page);
    const genes = (await catalog(page)).slice(0, 3);
    await pickGenes(page, genes);
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(input(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    expect(await getModel(page, "active_genes")).toEqual(genes);
    await expect(chips(page)).toHaveCount(genes.length);

    await chips(page).nth(1).locator('[data-slot="combobox-chip-remove"]').click();
    await expect.poll(() => getModel(page, "active_genes")).toEqual([genes[0], genes[2]]);
    await controls(page).locator('[data-slot="combobox-clear"]').click();
    await expect.poll(() => getModel(page, "active_genes")).toEqual([]);
    await expect(chips(page)).toHaveCount(0);
  });
});
