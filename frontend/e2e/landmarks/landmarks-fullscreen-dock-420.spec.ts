import { expect } from "@playwright/test";

import { test } from "../fixtures";
import { stabilizeUi, waitForEngine } from "../helpers";

const volumeHarness = process.env.E2E_HARNESS === "landmarks-volume";
const issue3953d = (process.env.E2E_VOLUME_PROFILE ?? "toy") === "issue395-3d";

/** Issue #420: fullscreen dock height must stay above minimap and depth rail. */
test.describe("fullscreen dock chrome (#420)", () => {
  test(
    "docks end above minimap and depth rail in fullscreen",
    { tag: "@isolated" },
    async ({ page }) => {
      await page.goto("/?fixture=/fixture.json", { waitUntil: "networkidle" });
      await waitForEngine(page);

      const root = page.locator(".milume-widget.landmarks");
      await expect(root).not.toHaveClass(/landmarks--narrow/);

      const regularLeft = await page.locator(".landmarks__chrome-dock--left").boundingBox();
      expect(regularLeft).toBeTruthy();
      await page.getByRole("button", { name: "Full screen" }).click();
      await expect(root).toHaveClass(/landmarks--fs/);

      const { leftOk, rightOk, leftBottom, rightBottom, minimapTop, railTop, leftW, rightW } =
        await page.evaluate(() => {
          const left = document.querySelector(".landmarks__chrome-dock--left");
          const right = document.querySelector(".landmarks__chrome-dock--right");
          const minimap = document.querySelector(".landmarks__chrome-minimap");
          const rail = document.querySelector(".landmarks__chrome-depth-rail");
          if (!left || !right || !minimap) {
            throw new Error("expected docks and minimap");
          }
          const lb = left.getBoundingClientRect();
          const rb = right.getBoundingClientRect();
          const mm = minimap.getBoundingClientRect();
          const railShown = rail && getComputedStyle(rail).display !== "none";
          const dr = railShown ? rail.getBoundingClientRect() : null;
          const overlaps = (a: DOMRect, b: DOMRect) =>
            a.left < b.right - 0.75 &&
            a.right > b.left + 0.75 &&
            a.top < b.bottom - 0.75 &&
            a.bottom > b.top + 0.75;
          return {
            leftOk: !overlaps(lb, mm) && (!dr || !overlaps(lb, dr)),
            rightOk: !overlaps(rb, mm),
            leftBottom: lb.bottom,
            rightBottom: rb.bottom,
            minimapTop: mm.top,
            railTop: dr ? dr.top : null,
            leftW: lb.width,
            rightW: rb.width,
          };
        });

      expect(leftW, "fullscreen left dock matches the regular dock width").toBeCloseTo(
        regularLeft!.width,
        0,
      );
      expect(rightW, "fullscreen right dock matches the left dock width").toBeCloseTo(leftW, 0);
      expect(leftOk, `left dock covers minimap ${minimapTop} or depth rail ${railTop} (bottom ${leftBottom})`).toBe(
        true,
      );
      expect(rightOk, `right dock covers minimap top ${minimapTop} (bottom ${rightBottom})`).toBe(true);

      await page.getByRole("button", { name: "Exit full screen" }).click();
      await expect(root).not.toHaveClass(/landmarks--fs/);
    },
  );

  test(
    "issue395-3d harness: docks end above minimap and depth rail in fullscreen (per side)",
    { tag: "@isolated" },
    async ({ page }) => {
      test.skip(!volumeHarness || !issue3953d, "requires E2E_HARNESS=landmarks-volume and E2E_VOLUME_PROFILE=issue395-3d");

      await page.goto("/", { waitUntil: "networkidle" });
      await waitForEngine(page);
      await stabilizeUi(page);

      const root = page.locator(".milume-widget.landmarks");
      await expect(root).not.toHaveClass(/landmarks--narrow/);
      await expect(root).not.toHaveClass(/landmarks--no-z/);

      await page.getByRole("button", { name: "Full screen" }).click();
      await expect(root).toHaveClass(/landmarks--fs/);

      await page.evaluate(() => {
        const leftPanel = document.querySelector(".landmarks__chrome-dock--left .landmarks__layers-panel");
        const rightStack = document.querySelector(
          '.landmarks__chrome-dock--right [data-testid="info-explore-stack"]',
        );
        if (leftPanel) leftPanel.style.minHeight = "2000px";
        if (rightStack) rightStack.style.minHeight = "2000px";
      });
      await page.waitForTimeout(150);

      const {
        leftOk,
        rightOk,
        leftBottom,
        rightBottom,
        minimapTop,
        railTop,
        depthRailVar,
        leftW,
        rightW,
        minimapW,
        railW,
      } = await page.evaluate(() => {
        const left = document.querySelector(".landmarks__chrome-dock--left");
        const right = document.querySelector(".landmarks__chrome-dock--right");
        const minimap = document.querySelector(".landmarks__chrome-minimap");
        const rail = document.querySelector(".landmarks__chrome-depth-rail");
        const widget = document.querySelector(".milume-widget.landmarks");
        if (!left || !right || !widget) {
          throw new Error("expected left dock, right dock, and widget root");
        }
        const lb = left.getBoundingClientRect();
        const rb = right.getBoundingClientRect();
        const mm =
          minimap && getComputedStyle(minimap).display !== "none" ? minimap.getBoundingClientRect() : null;
        const dr = rail && getComputedStyle(rail).display !== "none" ? rail.getBoundingClientRect() : null;
        if (!mm) throw new Error("expected minimap in harness");
        if (!dr) throw new Error("expected depth rail in 3D harness");
        const depthRailVar = getComputedStyle(widget).getPropertyValue("--lm-depth-rail-active").trim();
        const overlaps = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 0.75 &&
          a.right > b.left + 0.75 &&
          a.top < b.bottom - 0.75 &&
          a.bottom > b.top + 0.75;
        return {
          leftOk: !overlaps(lb, dr),
          rightOk: !overlaps(rb, mm),
          leftBottom: lb.bottom,
          rightBottom: rb.bottom,
          minimapTop: mm.top,
          railTop: dr.top,
          depthRailVar,
          leftW: lb.width,
          rightW: rb.width,
          minimapW: mm.width,
          railW: dr.width,
        };
      });

      expect(depthRailVar, "depth rail CSS var should be non-zero when rail is mounted").not.toMatch(
        /^(0|0px)\s*$/,
      );
      expect(leftW, "left dock should not be collapsed width").toBeGreaterThan(8);
      expect(rightW, "right dock should not be collapsed width").toBeGreaterThan(8);
      expect(minimapW, "minimap should be visible").toBeGreaterThan(8);
      expect(railW, "depth rail should be visible").toBeGreaterThan(8);

      expect(
        leftOk,
        `left dock covers the depth rail (bottom ${leftBottom}, rail top ${railTop})`,
      ).toBe(true);
      expect(
        rightOk,
        `right dock covers the minimap (bottom ${rightBottom}, minimap top ${minimapTop})`,
      ).toBe(true);

      await page.getByRole("button", { name: "Exit full screen" }).click();
      await expect(root).not.toHaveClass(/landmarks--fs/);
    },
  );
});
