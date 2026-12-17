import { expect, type Page } from "@playwright/test";

import { test } from "../fixtures";
import { bootLandmarksHarness, canvasBox, getModel, setModel } from "../helpers";

async function railOpacity(page: Page) {
  return page.locator("[data-testid='landmarks-rail']").evaluate((el) => getComputedStyle(el).opacity);
}

async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

test("rail controls sit inside the rail", async ({ page }) => {
  await bootLandmarksHarness(page);
  const hit = await page.evaluate(() => {
    const btn = document.querySelector("[aria-label='Select']");
    const rail = document.querySelector(".landmarks-shell__rail");
    if (!(btn instanceof HTMLElement) || !(rail instanceof HTMLElement)) return "missing";
    const r = btn.getBoundingClientRect();
    const railBox = rail.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const inside =
      x >= railBox.left && x <= railBox.right && y >= railBox.top && y <= railBox.bottom;
    return inside && top && btn.contains(top) ? "hit" : "miss";
  });
  expect(hit).toBe("hit");
});

test.describe("docked shell", () => {
  test.beforeEach(async ({ page }) => {
    await bootLandmarksHarness(page);
  });

  test("rail is hidden at rest and shows on hover and keyboard focus", async ({ page }) => {
    await rest(page);
    await expect.poll(() => railOpacity(page)).toBe("0");

    await page.locator(".landmarks-shell").hover({ position: { x: 80, y: 40 } });
    await expect.poll(() => railOpacity(page)).toBe("1");

    await rest(page);
    await expect.poll(() => railOpacity(page)).toBe("0");
    await page.locator(".landmarks-shell").focus();
    await page.keyboard.press("Tab");
    await expect.poll(() => railOpacity(page)).toBe("1");
    const inside = await page.evaluate(() => {
      const rail = document.querySelector("[data-testid='landmarks-rail']");
      const active = document.activeElement;
      return Boolean(rail && active && rail.contains(active));
    });
    expect(inside).toBe(true);
  });

  test("panel collapses and the tabs switch the mounted controls", async ({ page }) => {
    const panel = page.locator("[data-shell-panel]");
    await expect(panel).toHaveAttribute("data-collapsed", "false");
    await expect(page.getByTestId("panel-section-layers")).toBeVisible();

    await page.getByTestId("shell-panel-toggle").click();
    await expect(panel).toHaveAttribute("data-collapsed", "true");
    await expect(page.getByTestId("panel-section-layers")).toBeHidden();

    await page.getByRole("button", { name: "Show left panel" }).click();
    await expect(panel).toHaveAttribute("data-collapsed", "false");

    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await expect(page.getByTestId("explore-color-by")).toBeVisible();
    await expect(page.getByTestId("panel-section-layers")).toBeHidden();

    await page.getByRole("tab", { name: "Info", exact: true }).click();
    await expect(page.getByTestId("info-chart-well")).toBeVisible();

    await page.getByRole("tab", { name: "Inspect", exact: true }).click();
    await expect(page.getByTestId("info-chart-well")).toBeHidden();

    await page.getByRole("tab", { name: "Layers", exact: true }).click();
    await expect(page.getByTestId("panel-section-layers")).toBeVisible();
  });

  test("a toolbar menu stays inside the widget, including fullscreen", async ({ page }) => {
    const openMenu = async () => {
      await page.getByRole("button", { name: /Lasso\. Right-click for shape menu/ }).click({ button: "right" });
      await expect(page.getByRole("menu").last()).toBeVisible();
    };
    const menuInsideWidget = () =>
      page.evaluate(() => {
        const widget = document.querySelector(".milume-widget.landmarks");
        const visible = [...document.querySelectorAll("[role='menu']")].filter(
          (menu) => menu.getClientRects().length > 0,
        );
        return Boolean(widget && visible.length > 0 && visible.every((menu) => widget.contains(menu)));
      });

    await openMenu();
    expect(await menuInsideWidget()).toBe(true);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Full screen" }).click();
    await expect(page.locator(".milume-widget.landmarks")).toHaveClass(/landmarks--fs/);
    await openMenu();
    expect(await menuInsideWidget()).toBe(true);
    const inFullscreen = await page.evaluate(() => {
      const fs = document.fullscreenElement ?? document.querySelector(".milume-widget.landmarks.landmarks--fs");
      const visible = [...document.querySelectorAll("[role='menu']")].filter(
        (menu) => menu.getClientRects().length > 0,
      );
      return Boolean(fs && visible.length > 0 && visible.every((menu) => fs.contains(menu)));
    });
    expect(inFullscreen).toBe(true);
  });

  test("open toolbar, canvas, and gene menus stay inside the widget root", async ({ page }) => {
    const popupInsideWidget = (selector: string) =>
      page.evaluate((sel) => {
        const widget = document.querySelector(".milume-widget.landmarks");
        const nodes = [...document.querySelectorAll(sel)].filter(
          (node) => node.getClientRects().length > 0,
        );
        return Boolean(widget && nodes.length > 0 && nodes.every((node) => widget.contains(node)));
      }, selector);

    await page.getByRole("button", { name: /Lasso\. Right-click for shape menu/ }).click({ button: "right" });
    await expect(page.getByRole("menu").last()).toBeVisible();
    expect(await popupInsideWidget("[role='menu']")).toBe(true);
    await page.keyboard.press("Escape");

    const [xMin, xMax] = (await getModel(page, "x_bounds")) as [number, number];
    const [yMin, yMax] = (await getModel(page, "y_bounds")) as [number, number];
    await setModel(page, {
      landmarks: [
        {
          id: "portal-lm",
          type: "point",
          vertices: [[(xMin + xMax) / 2, (yMin + yMax) / 2]],
          line_style: "solid",
          color: "#00e5ff",
        },
      ],
      selected_kind: "landmark",
      selected_index: 0,
      mode: "select",
    });
    const box = await canvasBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5, { button: "right" });
    await expect(page.getByTestId("landmarks-canvas-menu")).toBeVisible();
    expect(await popupInsideWidget("[data-testid='landmarks-canvas-menu']")).toBe(true);
    await page.keyboard.press("Escape");

    const right = page.locator(".landmarks__chrome-dock--right");
    if ((await right.getAttribute("data-collapsed")) === "true") {
      await page.getByRole("button", { name: "Show left panel" }).click();
    }
    await page.getByRole("tab", { name: "Explore", exact: true }).click();
    await page.getByTestId("explore-color-by").getByRole("tab", { name: "genes" }).click();
    const genePicker = page.getByTestId("explore-color-controls").getByPlaceholder("Select genes");
    await genePicker.click();
    await page.keyboard.type("a");
    await expect(page.getByRole("listbox")).toBeVisible();
    expect(await popupInsideWidget("[role='listbox']")).toBe(true);
  });

  test("a menu opened in a shadow root stays in that root", async ({ page }) => {
    await page.locator(".landmarks-shell").hover({ position: { x: 12, y: 24 } });
    await page.getByRole("button", { name: /Lasso\. Right-click for shape menu/ }).click({ button: "right" });
    await expect(page.getByRole("menu").last()).toBeVisible();
    await page.evaluate(() => {
      const host = document.createElement("div");
      host.id = "shell-shadow-host";
      const shadow = host.attachShadow({ mode: "open" });
      const cell = document.querySelector(".harness-cell-output");
      if (!cell) throw new Error("missing harness cell");
      shadow.appendChild(cell);
      document.body.appendChild(host);
    });
    const rooted = await page.evaluate(() => {
      const host = document.getElementById("shell-shadow-host");
      const shadow = host?.shadowRoot;
      const menus = [...(shadow?.querySelectorAll("[role='menu']") ?? [])].filter(
        (menu) => menu.getClientRects().length > 0,
      );
      return Boolean(shadow && menus.length > 0 && menus.every((menu) => menu.getRootNode() === shadow));
    });
    expect(rooted).toBe(true);
  });

  test("the open panel is flush with the rail and the canvas stops at the panel", async ({ page }) => {
    const boxes = () =>
      page.evaluate(() => {
        const rail = document.querySelector(".landmarks-shell__rail")?.getBoundingClientRect();
        const panel = document.querySelector("[data-shell-panel]")?.getBoundingClientRect();
        const canvas = document.querySelector("canvas.landmarks__webgl")?.getBoundingClientRect();
        const widget = document.querySelector(".milume-widget.landmarks")?.getBoundingClientRect();
        if (!rail || !panel || !canvas || !widget) return null;
        return {
          gap: panel.left - rail.right,
          seam: panel.right - canvas.left,
          canvasLeft: canvas.left - rail.right,
          canvasRight: widget.right - canvas.right,
          collapsed: document.querySelector("[data-shell-panel]")?.getAttribute("data-collapsed"),
        };
      });
    await expect.poll(async () => Math.abs((await boxes())?.gap ?? 99)).toBeLessThanOrEqual(1);
    await expect.poll(async () => Math.abs((await boxes())?.seam ?? 99)).toBeLessThanOrEqual(1);
    await page.getByTestId("shell-panel-toggle").click();
    await expect(page.locator("[data-shell-panel]")).toHaveAttribute("data-collapsed", "true");
    await expect.poll(async () => Math.abs((await boxes())?.canvasLeft ?? 99)).toBeLessThanOrEqual(1);
    await expect.poll(async () => Math.abs((await boxes())?.canvasRight ?? 99)).toBeLessThanOrEqual(2);
  });

  test("fits the default height and a 1110px-wide cell", async ({ page }) => {
    const height = await page.locator(".landmarks__body").evaluate((el) => el.getBoundingClientRect().height);
    expect(height).toBeCloseTo(550, 0);
    await page.setViewportSize({ width: 1110, height: 800 });
    await expect
      .poll(() => page.locator(".milume-widget.landmarks").evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 480, height: 700 });
    await expect
      .poll(() => page.locator(".milume-widget.landmarks").evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
  });
});
