import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontend = join(here, "..");
const uiDir = join(frontend, "src/components/ui");
const guarded = [
  "package.json",
  "package-lock.json",
  "components.json",
  "src/styles/globals.css",
  "src/styles/tokens.css",
];

export function registrySource(source) {
  const withoutReact = source.replace(/^import \* as React from ["']react["'];?\r?\n/m, "");
  if (withoutReact !== source && !/\bReact\b/.test(withoutReact)) return withoutReact;
  return source;
}

function fileNames(dir) {
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isFile())
    .sort();
}

export function compareRegistries(liveDir, generatedDir) {
  const live = new Set(fileNames(liveDir));
  const generated = new Set(fileNames(generatedDir));
  const errors = [];
  for (const name of generated) {
    if (!live.has(name)) errors.push(`extra file ${name}`);
  }
  for (const name of live) {
    if (!generated.has(name)) errors.push(`missing file ${name}`);
  }
  for (const name of live) {
    if (!generated.has(name)) continue;
    const want = registrySource(readFileSync(join(generatedDir, name), "utf8"));
    const got = readFileSync(join(liveDir, name), "utf8");
    if (want !== got) errors.push(`differs ${name}`);
  }
  return errors;
}

function snapshot(paths) {
  return new Map(paths.map((rel) => [rel, readFileSync(join(frontend, rel))]));
}

function restore(saved) {
  for (const [rel, bytes] of saved) {
    const path = join(frontend, rel);
    const current = readFileSync(path);
    if (!current.equals(bytes)) writeFileSync(path, bytes);
  }
}

function snapshotUi() {
  return new Map(fileNames(uiDir).map((name) => [name, readFileSync(join(uiDir, name))]));
}

function restoreUi(saved) {
  const now = new Set(fileNames(uiDir));
  for (const name of now) {
    if (!saved.has(name)) rmSync(join(uiDir, name));
  }
  for (const [name, bytes] of saved) {
    const path = join(uiDir, name);
    if (!now.has(name) || !readFileSync(path).equals(bytes)) writeFileSync(path, bytes);
  }
}

function componentNames() {
  const list = JSON.parse(readFileSync(join(here, "ui-registry.json"), "utf8"));
  if (!Array.isArray(list.components) || list.components.length === 0) {
    throw new Error("ui-registry.json needs a components array");
  }
  return list.components;
}

function main() {
  const names = componentNames();
  const tmp = mkdtempSync(join(tmpdir(), "milume-ui-registry-"));
  const config = snapshot(guarded);
  const ui = snapshotUi();
  let status = 0;
  try {
    const run = spawnSync(
      "npx",
      ["shadcn@latest", "add", "--yes", "--overwrite", "--path", tmp, ...names],
      { cwd: frontend, encoding: "utf8" },
    );
    if (run.status !== 0) {
      console.error(run.stdout);
      console.error(run.stderr);
      console.error(`shadcn add exited ${run.status}`);
      status = run.status || 1;
    } else {
      const errors = compareRegistries(uiDir, tmp);
      if (errors.length) {
        console.error(errors.join("\n"));
        status = 1;
      } else {
        console.log("check:ui-registry ok");
      }
    }
  } finally {
    restore(config);
    restoreUi(ui);
    rmSync(tmp, { recursive: true, force: true });
  }
  process.exit(status);
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) main();
