import { expect, test } from "../fixtures";

import {
  applyMolabViewportStress,
  bootLandmarksHarness,
  setModel,
} from "../helpers";

test.describe("molab viewport stress (deferred layout, CSS scale)", () => {
  test.beforeEach(async ({ page }) => {
    await bootLandmarksHarness(page);
  });

  test("focused selection highlights seed cells when neighborhood is off", async ({ page }) => {
    await setModel(page, {
      selections: [
        {
          id: "molab-off",
          type: "points",
          point_indices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
          neighborhood: "off",
        },
      ],
      selected_kind: "selection",
      selected_index: 0,
    });
    await applyMolabViewportStress(page);
    await expect
      .poll(async () => {
        const o = await page.evaluate(() =>
          (window as any).__landmarksEngine.getNeighborhoodOverlay(),
        );
        return o.seedRoleCount as number;
      })
      .toBeGreaterThan(0);
  });
});
