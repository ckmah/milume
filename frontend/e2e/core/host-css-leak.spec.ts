import { expect, test } from "../fixtures";

/**
 * Plain notebook page (no shadow root). Host rules leave margin and box-sizing
 * on the user-agent baseline. Those computed values must match before and after
 * the widget stylesheet lands.
 */
const HOST = [
  "body",
  "#host-h1",
  "#host-h2",
  "#host-h3",
  "#host-button",
  "#host-input",
  "#host-select",
  "#host-plain",
] as const;

const PROPS = [
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "boxSizing",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "backgroundColor",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderTopStyle",
  "borderRadius",
  "color",
  "display",
  "appearance",
] as const;

async function hostStyles(page: import("@playwright/test").Page) {
  return page.evaluate(
    ({ selectors, props }) => {
      const out: Record<string, Record<string, string>> = {};
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) throw new Error(`missing ${sel}`);
        const cs = getComputedStyle(el);
        const row: Record<string, string> = {};
        for (const prop of props) row[prop] = cs[prop as keyof CSSStyleDeclaration] as string;
        out[sel] = row;
      }
      return out;
    },
    { selectors: HOST, props: PROPS },
  );
}

async function mountWidget(page: import("@playwright/test").Page) {
  await page.evaluate(async () => {
    const mod = await import("/host-leak-mount.ts");
    const slot = document.getElementById("widget-slot");
    if (!slot) throw new Error("missing #widget-slot");
    await mod.mountHostLeakWidget(slot);
  });
  await expect(page.locator("#widget-slot .milume-widget")).toBeVisible();
}

test.describe("widget CSS does not leak onto the notebook page", () => {
  test("host element styles match with the widget absent and present", { tag: "@isolated" }, async ({ page }) => {
    await page.goto("/host-leak.html");
    const absent = await hostStyles(page);
    await mountWidget(page);
    const present = await hostStyles(page);
    expect(present).toEqual(absent);

    const utilities = await page.evaluate(() => {
      const host = document.createElement("div");
      const shadow = host.attachShadow({ mode: "open" });
      document.body.appendChild(host);
      for (const node of document.querySelectorAll("style")) {
        shadow.appendChild(node.cloneNode(true));
      }
      shadow.adoptedStyleSheets = [...document.adoptedStyleSheets];
      const root = document.createElement("div");
      root.className = "milume-widget relative";
      const flex = document.createElement("div");
      flex.className = "flex";
      root.appendChild(flex);
      const portal = document.createElement("div");
      portal.setAttribute("data-milume-portal", "");
      const grid = document.createElement("div");
      grid.className = "grid";
      portal.appendChild(grid);
      shadow.append(root, portal);
      const widgetButton = document.createElement("button");
      widgetButton.type = "button";
      document.querySelector("#widget-slot .milume-widget")?.appendChild(widgetButton);
      return {
        rootPosition: getComputedStyle(document.querySelector("#widget-slot .milume-widget")!).position,
        shadowFlex: getComputedStyle(flex).display,
        portalGrid: getComputedStyle(grid).display,
        widgetButtonBg: getComputedStyle(widgetButton).backgroundColor,
        hostButtonBg: getComputedStyle(document.querySelector("#host-button")!).backgroundColor,
      };
    });
    expect(utilities.rootPosition).toBe("relative");
    expect(utilities.shadowFlex).toBe("flex");
    expect(utilities.portalGrid).toBe("grid");
    expect(utilities.widgetButtonBg).toBe("rgba(0, 0, 0, 0)");
    expect(utilities.hostButtonBg).not.toBe(utilities.widgetButtonBg);
  });

  test("dark host theme reaches the widget and the portal", { tag: "@isolated" }, async ({ page }) => {
    await page.goto("/host-leak.html");
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-theme", "dark");
    });
    const absent = await hostStyles(page);
    await mountWidget(page);
    expect(await hostStyles(page)).toEqual(absent);
    // The live portal copies the widget's own dark class. The probe is not that node.
    await page.locator("#portal-probe").evaluate((el) => el.classList.add("dark"));
    const background = await page.locator("#widget-slot .milume-widget").evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--background").trim(),
    );
    const portalBackground = await page.locator("#portal-probe").evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--background").trim(),
    );
    expect(background).toBe("#141414");
    expect(portalBackground).toBe("#141414");
  });

  test("a host theme variable replaces the widget fallback", { tag: "@isolated" }, async ({ page }) => {
    await page.goto("/host-leak.html");
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--jp-layout-color0", "#123456");
    });
    await mountWidget(page);
    const read = () =>
      page.evaluate(() => {
        const value = (sel: string) =>
          getComputedStyle(document.querySelector(sel)!).getPropertyValue("--background").trim();
        return {
          widget: value("#widget-slot .milume-widget"),
          portal: value("#portal-probe"),
        };
      });
    expect(await read()).toEqual({ widget: "#123456", portal: "#123456" });

    await page.evaluate(() => {
      document.documentElement.style.removeProperty("--jp-layout-color0");
      document.documentElement.setAttribute("data-theme", "dark");
      document.documentElement.style.setProperty("--marimo-background", "#abcdef");
    });
    expect(await read()).toEqual({ widget: "#abcdef", portal: "#abcdef" });
  });
});
