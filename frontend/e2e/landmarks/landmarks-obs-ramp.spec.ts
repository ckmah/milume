import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";

import { bootLandmarksHarness, getModel, setModel, waitForEngine } from "../helpers";

function formatLegendValue(value: number) {
  const a = Math.abs(value);
  if (a !== 0 && (a >= 1000 || a < 0.01)) return value.toExponential(1);
  if (a >= 100) return value.toFixed(0);
  if (a >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

const obsColor = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../dev/harness-twin-obs-color.json", import.meta.url)), "utf8"),
);

async function openExploreRight(page: Page) {
  const right = page.locator(".landmarks__chrome-dock--right");
  if ((await right.getAttribute("data-collapsed")) === "true") {
    await page.getByRole("button", { name: "Show left panel" }).click();
  }
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await expect(right).toHaveAttribute("data-collapsed", "false");
  return right;
}

test("numeric obs coloring shows one ColorRamp legend on Info", async ({ page }) => {
  await bootLandmarksHarness(page);
  await waitForEngine(page);
  await setModel(page, obsColor);
  await expect
    .poll(async () => ((await getModel(page, "_color_state")) as { color_mode?: string }).color_mode)
    .toBe("obs");

  const right = await openExploreRight(page);
  await right.getByTestId("explore-color-by").getByRole("tab", { name: "num" }).click();
  await page.getByRole("tab", { name: "Info", exact: true }).click();

  const strip = right.getByTestId("num-heat-strip");
  await expect(strip).toBeVisible();
  await expect(strip.getByRole("img")).toBeVisible();
  await expect(strip.getByTestId("num-heat-max")).toHaveText(formatLegendValue(obsColor.color_vmax));
  await expect(page.getByTestId("obs-ramp-legend")).toHaveCount(0);
});
