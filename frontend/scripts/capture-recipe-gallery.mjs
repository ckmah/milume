/**
 * Screenshot each recipe notebook's default view in light and dark.
 *
 *   cd frontend && npm run build && node scripts/capture-recipe-gallery.mjs
 *
 * Writes website/content/assets/recipes/<slug>/{light,dark}.png.
 * Starts `marimo run` for each notebook, waits for the widget canvas, then stops it.
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const GALLERY = path.join(ROOT, "demos", "recipes", "gallery.toml");
const OUT = path.join(ROOT, "website", "content", "assets", "recipes");

const slugs = [...readFileSync(GALLERY, "utf8").matchAll(/^slug = "([a-z0-9_]+)"/gm)].map(
  (match) => match[1],
);
if (!slugs.length) {
  console.error("capture-recipe-gallery: no slugs in", GALLERY);
  process.exit(1);
}

function waitForHttp(url, proc) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(async () => {
      if (proc.exitCode != null) {
        clearInterval(timer);
        reject(new Error(`marimo exited ${proc.exitCode} before ${url}`));
        return;
      }
      if (Date.now() - started > 60_000) {
        clearInterval(timer);
        reject(new Error(`timed out waiting for ${url}`));
        return;
      }
      try {
        const response = await fetch(url);
        if (response.ok || response.status === 401) {
          clearInterval(timer);
          resolve();
        }
      } catch {
        // server not up yet
      }
    }, 400);
  });
}

async function widgetLocator(page) {
  const canvas = page.locator("marimo-anywidget canvas, .milume-widget canvas").first();
  await canvas.waitFor({ state: "visible", timeout: 360_000 });
  const widget = page.locator(".milume-widget").first();
  if (await widget.count()) return widget;
  return page.locator("marimo-anywidget").first();
}

async function shoot(page, file) {
  const widget = await widgetLocator(page);
  await page.waitForTimeout(800);
  await widget.screenshot({ path: file });
}

const browser = await chromium.launch({
  headless: true,
  args: ["--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle"],
});

let port = 2721;
for (const slug of slugs) {
  const notebook = path.join(ROOT, "demos", "recipes", `${slug}.py`);
  const proc = spawn(
    "uv",
    [
      "run",
      "--group",
      "demo",
      "marimo",
      "run",
      notebook,
      "--headless",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--no-token",
      "--no-sandbox",
    ],
    { cwd: ROOT, stdio: "inherit" },
  );
  const base = `http://127.0.0.1:${port}/`;
  try {
    await waitForHttp(base, proc);
    const dest = path.join(OUT, slug);
    mkdirSync(dest, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: 1100, height: 720 },
      deviceScaleFactor: 1,
      colorScheme: "light",
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => console.log("pageerror", err.message));
    await page.addInitScript(() => {
      const root = document.documentElement;
      if (root) root.setAttribute("data-md-color-scheme", "default");
    });
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120_000 });
    const light = path.join(dest, "light.png");
    await shoot(page, light);
    console.log("capture-recipe-gallery:", light);
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-md-color-scheme", "slate");
    });
    await page.waitForTimeout(600);
    const dark = path.join(dest, "dark.png");
    await shoot(page, dark);
    console.log("capture-recipe-gallery:", dark);
    await context.close();
  } finally {
    proc.kill("SIGTERM");
    await new Promise((resolve) => proc.once("exit", resolve));
  }
  port += 1;
}

await browser.close();
