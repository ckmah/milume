import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";

import { bootLandmarksHarness, getModel } from "../helpers";

async function openGenesTab(page: Page) {
  const right = page.locator(".landmarks__chrome-dock--right");
  if ((await right.getAttribute("data-collapsed")) === "true") {
    await page.getByRole("button", { name: "Show left panel" }).click();
  }
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await page.getByTestId("explore-color-by").getByRole("tab", { name: "genes" }).click();
}

async function pickerListState(page: Page) {
  return page.evaluate(() => {
    const empty = document.querySelector('[data-slot="combobox-empty"]');
    const emptyText = empty?.textContent?.trim() ?? "";
    const emptyVisible =
      empty instanceof HTMLElement &&
      emptyText.includes("No genes found") &&
      document.querySelectorAll('[data-slot="combobox-item"]').length === 0;
    const optionCount = document.querySelectorAll('[data-slot="combobox-item"]').length;
    const inputEl = document.querySelector(
      '[data-testid="explore-color-controls"] [data-slot="combobox-chip-input"]',
    ) as HTMLInputElement | null;
    return {
      input: inputEl?.value ?? "",
      optionCount,
      emptyVisible,
    };
  });
}

test.describe("Landmarks genes combobox filter sync (#387)", () => {
  test("empty popup stays search-first; a typed query shows matches", async ({ page }) => {
    await bootLandmarksHarness(page);
    await openGenesTab(page);
    await expect.poll(async () => ((await getModel(page, "_color_options")) as { genes: unknown[] }).genes).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "Abtb3" })]),
    );

    const genePicker = page.getByTestId("explore-color-controls").getByPlaceholder("Select genes");
    await genePicker.click();
    const empty = await pickerListState(page);
    expect(empty.input).toBe("");
    expect(empty.optionCount).toBe(0);
    expect(empty.emptyVisible).toBe(true);

    await page.keyboard.type("Abtb3");
    await expect(page.getByRole("option", { name: "Abtb3", exact: true })).toBeVisible();
    const matched = await pickerListState(page);
    expect(matched.optionCount).toBeGreaterThan(0);
    expect(matched.emptyVisible).toBe(false);
  });
});
