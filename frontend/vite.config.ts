import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, transformWithEsbuild, type Plugin, type ResolvedConfig } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(rootDir, "..");
const devDir = path.resolve(rootDir, "dev");
const outDir = path.resolve(repoRoot, "milume/static/bundled");

/** One entry per anywidget that uses shadcn/React. */
const widgetEntries = {
  landmarks: path.resolve(rootDir, "src/widgets/landmarks/index.tsx"),
};

const buildWidget = process.env.MILUME_BUILD_WIDGET;
const entries =
  buildWidget && buildWidget in widgetEntries
    ? { [buildWidget]: widgetEntries[buildWidget as keyof typeof widgetEntries] }
    : widgetEntries;
const singleWidget = Object.keys(entries).length === 1;

const devWidget = process.env.DEV_WIDGET;

// The slider spec and the design-system harness each start a dev server.
// Vite publishes optimized deps by renaming one `deps` directory. A second
// server renaming that same directory answers the first page with
// 504 Outdated Optimize Dep, and the page stays blank. Key the cache by port.
function designSystemCacheName(argv: string[]): string {
  let port: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") port = argv[i + 1];
    else if (arg.startsWith("--port=")) port = arg.slice("--port=".length);
  }
  return port ? `design-system-${port}` : "design-system";
}

/** landmarks-volume harness data: toy (CI), xsmall/small (HF Pyxa), or colon A2 (local hero). */
const volumeProfile =
  process.env.MILUME_VOLUME_PROFILE === "small"
    ? "small"
    : process.env.MILUME_VOLUME_PROFILE === "xsmall"
      ? "xsmall"
      : process.env.MILUME_VOLUME_PROFILE === "colon"
        ? "colon"
        : process.env.MILUME_VOLUME_PROFILE === "issue122-2d"
          ? "issue122-2d"
          : process.env.MILUME_VOLUME_PROFILE === "issue395-3d"
            ? "issue395-3d"
            : "toy";
const volumeFixtureFile =
  volumeProfile === "small"
    ? "landmarks-volume-fixture.small.json"
    : volumeProfile === "xsmall"
      ? "landmarks-volume-fixture.xsmall.json"
      : volumeProfile === "colon"
        ? "landmarks-volume-fixture.colon.json"
        : volumeProfile === "issue122-2d"
          ? "landmarks-volume-fixture.issue122-2d.json"
          : volumeProfile === "issue395-3d"
            ? "landmarks-volume-fixture.issue395-3d.json"
            : "landmarks-volume-fixture.json";
const harnessRoots: Record<string, string> = {
  "landmarks-volume": path.resolve(devDir, "landmarks-volume"),
  "design-system": path.resolve(devDir, "design-system"),
};
const harnessRoot = harnessRoots[devWidget ?? ""] ?? devDir;
const previewBuild = process.env.MILUME_PREVIEW === "1";

// Single deck.gl / luma.gl stack for all widgets (9.2.x). npm overrides dedupe
// Viv's nested peers to these root copies; each widget bundle still ships its own
// ESM chunk — there is no shared runtime Deck across anywidgets in a notebook cell.
const deckPackages = [
  "@deck.gl/core",
  "@deck.gl/layers",
  "@deck.gl/extensions",
  "@deck.gl/widgets",
  "@deck.gl/mesh-layers",
  "@deck.gl/geo-layers",
  "@deck.gl/react",
];
const lumaPackages = [
  "@luma.gl/constants",
  "@luma.gl/core",
  "@luma.gl/engine",
  "@luma.gl/shadertools",
  "@luma.gl/webgl",
  "@luma.gl/gltf",
];

const sharedResolve = {
  alias: {
    "@": path.resolve(rootDir, "src"),
    ...Object.fromEntries(
      [...deckPackages, ...lumaPackages].map((name) => [
        name,
        path.resolve(rootDir, "node_modules", name),
      ]),
    ),
    "@thi.ng/geom-accel": path.resolve(rootDir, "node_modules/@thi.ng/geom-accel"),
    "polygon-clipping": path.resolve(
      rootDir,
      "node_modules/polygon-clipping/dist/polygon-clipping.esm.js",
    ),
  },
};

const sharedServer = {
  fs: { allow: [repoRoot] },
};

function serveLandmarksVolumeFixture() {
  return {
    name: "serve-landmarks-volume-fixture",
    configureServer(server: { middlewares: { use: Function } }) {
      if (devWidget !== "landmarks-volume") return;
      server.middlewares.use("/fixture.json", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        fs.createReadStream(path.resolve(devDir, volumeFixtureFile)).pipe(res);
      });
    },
  };
}

/**
 * Vite's ES lib mode minifies identifiers and syntax but keeps whitespace, so
 * downstream bundlers can still see `@__PURE__` annotations. landmarks.mjs is the
 * final artifact anywidget loads (nothing tree-shakes it again), so strip whitespace
 * too (#318). Same esbuild minifier, same build target; still one file.
 */
/** Preview builds are served under /<repo>/pr/<n>/, so the harness fixture cannot stay at the domain root. */
function previewFixtureBase(): Plugin {
  const base = process.env.MILUME_PREVIEW_BASE || "/";
  const fixture = `${base.endsWith("/") ? base : `${base}/`}fixture.json`;
  return {
    name: "milume-preview-fixture-base",
    apply: "build",
    transform(code, id) {
      if (!id.replaceAll("\\", "/").endsWith("/dev/mock-model.ts")) return null;
      return code.replaceAll('"/fixture.json"', JSON.stringify(fixture));
    },
  };
}

function widgetPopupPortal(): Plugin {
  return {
    name: "milume-widget-popup-portal",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0].replaceAll("\\", "/");
      if (!file.includes("/src/components/ui/")) return null;
      const next = code
        .replace(
          /from (["'])@base-ui\/react\/(menu|tooltip|popover|preview-card|context-menu|select)\1/g,
          'from "@/lib/widget-popup-portal"',
        )
        .replace(/from (["'])@base-ui\/react\1/g, 'from "@/lib/widget-popup-portal"');
      return next === code ? null : { code: next, map: null };
    },
  };
}

function minifyWidgetBundle(): Plugin {
  let target: ResolvedConfig["build"]["target"] = "esnext";
  return {
    name: "milume-minify-widget-bundle",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      target = config.build.target;
    },
    // generateBundle, not renderChunk: Vite's own esbuild renderChunk runs after
    // user plugins and would see unminified input either way.
    async generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const result = await transformWithEsbuild(chunk.code, chunk.fileName, {
          loader: "js",
          format: "esm",
          minify: true,
          target: target === false ? "esnext" : target,
          sourcemap: false,
        });
        chunk.code = result.code;
      }
    },
  };
}

const usesViv = devWidget === "landmarks-volume";

export default defineConfig(({ command }) => {
  if (command === "serve" || previewBuild) {
    const previewBase = process.env.MILUME_PREVIEW_BASE || "/";
    return {
      base: previewBuild ? previewBase : "/",
      root: harnessRoot,
      // One dep cache per harness: they pre-bundle different deps (Viv or not), and a
      // shared cache reused by another harness re-optimizes mid-test and reloads the page.
      cacheDir: path.resolve(
        rootDir,
        "node_modules/.vite",
        devWidget === "landmarks-volume"
          ? `landmarks-volume-${volumeProfile}`
          : devWidget === "design-system"
            ? designSystemCacheName(process.argv)
            : (devWidget ?? "landmarks"),
      ),
      // Missing OME-Zarr keys must 404. SPA fallback serves index.html (200),
      // and zarrita then fails to parse it instead of opening the v2 store.
      appType: usesViv ? "mpa" : "spa",
      publicDir: previewBuild
        ? false
        : devWidget === "landmarks-volume"
          ? path.resolve(devDir, "landmarks-volume/public")
          : undefined,
      plugins: [
        widgetPopupPortal(),
        react(),
        tailwindcss(),
        serveLandmarksVolumeFixture(),
        ...(previewBuild ? [previewFixtureBase()] : []),
      ],
      define: {
        __MILUME_VOLUME_FIXTURE_FILE__: JSON.stringify(volumeFixtureFile),
        ...(previewBuild
          ? {
              "process.env.NODE_ENV": JSON.stringify("production"),
              "process.env.POLYGON_CLIPPING_MAX_QUEUE_SIZE": "undefined",
              "process.env.POLYGON_CLIPPING_MAX_SWEEPLINE_SEGMENTS": "undefined",
            }
          : {}),
      },
      build: previewBuild
        ? {
            outDir: process.env.MILUME_PREVIEW_OUT,
            emptyOutDir: true,
            sourcemap: false,
          }
        : undefined,
      resolve: sharedResolve,
      // Viv harnesses need default dep optimization; landmarks excludes Viv. The scan
      // skips worker imports, so the mesh worker's deps are listed or their late
      // discovery reloads the page mid-test. The map backdrop loads the volume
      // pyramid through a dynamic import the scan also misses while Viv is
      // excluded. The first image URL then discovers these Deck and Luma
      // packages and reloads every open page.
      optimizeDeps: usesViv
        ? { include: ["earcut", "hyparquet", "polygon-clipping"] }
        : {
            exclude: ["@hms-dbmi/viv"],
            include: [
              "@deck.gl/react",
              "@deck.gl/geo-layers",
              "@luma.gl/constants",
              "@luma.gl/engine",
              "@luma.gl/shadertools",
            ],
          },
      server: sharedServer,
    };
  }

  return {
    plugins: [widgetPopupPortal(), react(), tailwindcss(), minifyWidgetBundle()],
    resolve: sharedResolve,
    server: sharedServer,
    // Browser ESM has no Node `process`. polygon-clipping reads optional
    // POLYGON_CLIPPING_* limits via process.env — stub them so the bundled
    // landmarks.mjs never contains a bare `process.env` (pytest guard).
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      "process.env.POLYGON_CLIPPING_MAX_QUEUE_SIZE": "undefined",
      "process.env.POLYGON_CLIPPING_MAX_SWEEPLINE_SEGMENTS": "undefined",
    },
    build: {
      outDir,
      emptyOutDir: true,
      lib: {
        entry: entries,
        formats: ["es"],
      },
      rollupOptions: {
        output: {
          entryFileNames: "[name].mjs",
          inlineDynamicImports: singleWidget,
          assetFileNames: (assetInfo) => {
            if (assetInfo.names?.some((name) => name.endsWith(".css"))) {
              return "widgets.css";
            }
            return "[name][extname]";
          },
        },
      },
    },
  };
});
