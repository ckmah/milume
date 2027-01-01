import { expect } from "@playwright/test";

import { test } from "../fixtures";
import { setModel, waitForEngine } from "../helpers";

const ILEUM_FIXTURE = "/e2e-galt-lasso-fixture.json";

async function openRightPanel(page: import("@playwright/test").Page) {
  const right = page.locator(".landmarks__chrome-dock--right");
  if ((await right.getAttribute("data-collapsed")) === "true") {
    await page.getByRole("button", { name: "Show left panel" }).click();
  }
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  return right;
}

test.describe("panel layout (option 1)", () => {
  test("landmark tool defaults to Spline", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    const bar = page.locator(".landmarks__chrome-tools");
    const landmark = bar.getByRole("button", {
      name: /Spline\. Right-click for landmark menu/,
    });
    await expect(landmark.locator("svg.lucide-spline")).toHaveCount(1);
  });

  test("right card exposes cat, num, genes, embed tabs", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    const right = await openRightPanel(page);
    const tabs = right.getByTestId("explore-color-by");
    await expect(tabs.getByRole("tab", { name: "cat" })).toBeVisible();
    await expect(tabs.getByRole("tab", { name: "num" })).toBeVisible();
    await expect(tabs.getByRole("tab", { name: "genes" })).toBeVisible();
    await expect(tabs.getByRole("tab", { name: "embed" })).toBeVisible();
  });

  test("ileum 2D hides depth rail and uses no-z layout", async ({ page }) => {
    await page.goto(`/?fixture=${encodeURIComponent(ILEUM_FIXTURE)}`, {
      waitUntil: "networkidle",
    });
    await waitForEngine(page);
    const root = page.locator(".milume-widget.landmarks");
    await expect(root).toHaveClass(/landmarks--no-z/);
    await expect(page.getByTestId("depth-rail")).toHaveCount(0);
  });

  test("default 2D fixture hides depth rail slot", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await expect(page.locator(".milume-widget.landmarks")).toHaveClass(/landmarks--no-z/);
    await expect(page.getByTestId("depth-rail")).toHaveCount(0);
  });

  test("the rail toggle sits beside the panel", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    const panel = await page.locator("[data-shell-panel]").boundingBox();
    const btn = await page.getByTestId("shell-panel-toggle").boundingBox();
    expect(panel && btn).toBeTruthy();
    expect(btn!.x + btn!.width).toBeLessThanOrEqual(panel!.x + 1);
    expect(btn!.width).toBeLessThanOrEqual(40);
  });

  test("collapsed panel opens again from the rail", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await page.getByTestId("shell-panel-toggle").click();
    await expect(page.locator(".landmarks__chrome-dock--left")).toHaveAttribute(
      "data-collapsed",
      "true",
    );
    await page.getByRole("button", { name: "Show left panel" }).click();
    await expect(page.locator(".landmarks__chrome-dock--left")).toHaveAttribute(
      "data-collapsed",
      "false",
    );
  });

  test("pinned landmark shows visible name in collapsed header", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await setModel(page, { selected_kind: "landmark", selected_index: 0 });
    await page.getByRole("button", { name: "Collapse Landmarks" }).click();
    const pinLabel = page
      .getByTestId("panel-section-landmarks")
      .locator(".landmarks-panel-section-header__pin-label");
    await expect(pinLabel).toHaveText("harness-point");
    await expect(pinLabel).toBeVisible();
    const textWidth = await pinLabel.evaluate((el) => el.getBoundingClientRect().width);
    expect(textWidth).toBeGreaterThan(8);
  });

  test("pinned header chip is borderless and shows full landmark name", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await setModel(page, { selected_kind: "landmark", selected_index: 0 });
    await page.getByRole("button", { name: "Collapse Landmarks" }).click();
    const pin = page
      .getByTestId("panel-section-landmarks")
      .locator(".landmarks-panel-section-header__pin");
    await expect(pin).toBeVisible();
    const borderWidth = await pin.evaluate((el) =>
      parseFloat(getComputedStyle(el).borderTopWidth),
    );
    expect(borderWidth).toBe(0);
    const label = pin.locator(".landmarks-panel-section-header__pin-label");
    await expect(label).toHaveText("harness-point");
  });

  test("cat tab selection copy and dual composition bars", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await setModel(page, { selected_kind: "selection", selected_index: 0 });
    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await page.getByRole("tab", { name: "cat" }).click();
    await page.getByRole("tab", { name: "Info", exact: true }).click();
    const context = page.getByTestId("info-context-row");
    await expect(context).toContainText(/^Selection:/);
    await expect(context).toContainText(/ of .* cells$/);
    const selectionBar = page.getByTestId("info-selection-bar");
    const allCellsBar = page.getByTestId("info-allcells-bar");
    await expect(selectionBar).toBeVisible();
    await expect(allCellsBar).toBeVisible();
    await expect(page.getByTestId("info-allcells-bar-row")).toContainText("All cells");
    await expect(selectionBar.getByRole("progressbar").first()).toBeVisible();
    await expect(allCellsBar.getByRole("progressbar").first()).toBeVisible();
    await expect(selectionBar).toContainText(/\d/);
    await expect(allCellsBar).toContainText(/\d/);
  });

  test("inspect square info row shows the window size and depth cut", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await setModel(page, {
      landmarks: [
        {
          id: "landmark 1",
          name: "landmark 1",
          type: "shape",
          vertices: [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
          size_um: 180.6,
          cut: [0, 10, 0, 10, 12.4, 40.6],
        },
      ],
      selected_kind: "landmark",
      selected_index: 0,
    });
    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await page.getByRole("tab", { name: "cat" }).click();
    await page.getByRole("tab", { name: "Info", exact: true }).click();
    const context = page.getByTestId("info-context-row");
    await expect(context).toContainText("181 µm window");
    await expect(context).toContainText("Depth 12–41 µm");
  });

  test("cat tab without selection shows All N cells", async ({ page }) => {
    await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
    await waitForEngine(page);
    await setModel(page, { selected_kind: "", selected_index: -1 });
    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await page.getByRole("tab", { name: "cat" }).click();
    await page.getByRole("tab", { name: "Info", exact: true }).click();
    await expect(page.getByTestId("info-context-row")).toContainText(/^All .* cells$/);
    await expect(page.getByTestId("info-stacked-bar")).toBeVisible();
    await expect(page.getByTestId("info-selection-bar")).toHaveCount(0);
  });
});
