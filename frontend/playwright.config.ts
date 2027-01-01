import { defineConfig, devices } from "@playwright/test";

const harness = process.env.E2E_HARNESS ?? "landmarks";
const viewportHeight = Number(process.env.E2E_VIEWPORT_H ?? 900);
const vitePort = Number(process.env.E2E_VITE_PORT ?? 5173);
const devBase = `http://127.0.0.1:${vitePort}`;
const webServerCommands: Record<string, string> = {
  landmarks: `npm run dev:landmarks -- --host 127.0.0.1 --port ${vitePort} --strictPort`,
  "landmarks-volume":
    process.env.E2E_VOLUME_PROFILE
      ? `cross-env DEV_WIDGET=landmarks-volume MILUME_VOLUME_PROFILE=${process.env.E2E_VOLUME_PROFILE} npm run dev:landmarks-volume -- --host 127.0.0.1 --port ${vitePort} --strictPort`
      : `npm run dev:landmarks-volume -- --host 127.0.0.1 --port ${vitePort} --strictPort`,
};
// The inspect cube redraws a ray-marched volume (image and labels) per frame; on
// SwiftShader one frame of an orbit or cut drag can take over a second.
const volume = harness === "landmarks-volume";
const volumeSmoke = volume && process.env.E2E_SMOKE === "1";
const smokeSpec = "**/landmarks-volume-smoke.spec.ts";
const webServerCommand =
  webServerCommands[harness] ?? webServerCommands.landmarks;

// Software GL (SwiftShader) costs ~4s per widget mount; local macOS runs use the GPU (E2E_GPU=0 opts out).
// Linux CI stays on SwiftShader because the canonical snapshots are rendered there.
const useGpu = process.platform === "darwin" && !process.env.CI && process.env.E2E_GPU !== "0";
const gpuArgs = useGpu ? ["--use-angle=metal", "--use-gl=angle", "--ignore-gpu-blocklist", "--enable-gpu"] : [];

/** Canonical visual snapshots: Linux Chromium (CI). Screenshot asserts run only with E2E_SCREENSHOTS=1. */
export default defineConfig({
  testDir: "./e2e",
  // The inspect-cube spec needs the unified 3D SpatialData served by its own harness.
  testIgnore:
    harness === "landmarks-volume"
      ? process.env.E2E_SMOKE === "1"
        ? ["**/hero-webgl.spec.ts", "**/hero-video.spec.ts", "**/landmarks-volume.spec.ts", "**/marimo/**"]
        : ["**/hero-webgl.spec.ts", "**/hero-video.spec.ts", smokeSpec, "**/marimo/**"]
      : [
          "**/landmarks-volume.spec.ts",
          "**/landmarks-cube-idle.spec.ts",
          "**/landmarks-display-redraw.spec.ts",
          "**/landmarks-inspect-minimap.spec.ts",
          smokeSpec,
          "**/hero-webgl.spec.ts",
          "**/hero-video.spec.ts",
          "**/marimo/**",
        ],
  timeout: volume && !volumeSmoke ? 240_000 : 90_000,
  expect: {
    timeout: volume ? 30_000 : 15_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.02,
      animations: "disabled",
    },
  },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A retry doubles the cost of a real failure; only CI needs one.
  retries: Number(process.env.E2E_RETRIES ?? (process.env.CI ? 1 : 0)),
  workers: Number(process.env.E2E_WORKERS ?? (volumeSmoke ? 1 : process.env.CI ? 2 : 4)),
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : [["list"]],
  snapshotPathTemplate:
    "{testDir}/{testFileDir}/{testFileName}-snapshots/{arg}{-projectName}{ext}",
  use: {
    ...devices["Desktop Chrome"],
    channel: (process.env.PLAYWRIGHT_CHANNEL as "chrome" | undefined) || undefined,
    baseURL: devBase,
    headless: true,
    // A click on a missing element fails here, not at the test timeout (240s on the volume harness).
    // CI draws on the CPU, where a click can wait several seconds for a still frame.
    actionTimeout: process.env.CI ? 10_000 : 3_000,
    // Page loads would otherwise inherit the action timeout.
    navigationTimeout: 30_000,
    trace: "on-first-retry",
    // Videos only on CI failure — avoids requiring ffmpeg locally.
    video: process.env.CI ? "retain-on-failure" : "off",
    viewport: { width: 1280, height: viewportHeight },
    deviceScaleFactor: 1,
    launchOptions: { args: [...gpuArgs, "--disable-lcd-text", "--font-render-hinting=none"] },
  },
  projects: [{
    name: "chromium",
    use: {
      ...devices["Desktop Chrome"],
      viewport: { width: 1280, height: viewportHeight },
      deviceScaleFactor: 1,
      channel: (process.env.PLAYWRIGHT_CHANNEL as "chrome" | undefined) || undefined,
    },
  }],
  webServer: {
    command: webServerCommand,
    // Volume harness serves fixture.json only when Vite is fully up; avoids ERR_CONNECTION_REFUSED
    // from agents running `npx playwright` while dev:landmarks-volume is still booting.
    url: harness === "landmarks-volume" ? `${devBase}/fixture.json` : devBase,
    reuseExistingServer: !process.env.CI || process.env.E2E_REUSE_VITE === "1",
    timeout: 120_000,
  },
});
