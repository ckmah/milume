import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { compareRegistries } from "./check-ui-registry.mjs";

function tree(root, files) {
  mkdirSync(root, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, name), text);
  }
  return root;
}

test("identical registries pass", () => {
  const root = mkdtempSync(join(tmpdir(), "ui-reg-"));
  const live = tree(join(root, "live"), { "button.tsx": "export {}\n" });
  const generated = tree(join(root, "gen"), { "button.tsx": "export {}\n" });
  assert.deepEqual(compareRegistries(live, generated), []);
  rmSync(root, { recursive: true, force: true });
});

test("a one-line difference fails", () => {
  const root = mkdtempSync(join(tmpdir(), "ui-reg-"));
  const live = tree(join(root, "live"), { "button.tsx": "export {}\n// edited\n" });
  const generated = tree(join(root, "gen"), { "button.tsx": "export {}\n" });
  assert.deepEqual(compareRegistries(live, generated), ["differs button.tsx"]);
  rmSync(root, { recursive: true, force: true });
});

test("an extra or missing file fails", () => {
  const root = mkdtempSync(join(tmpdir(), "ui-reg-"));
  const live = tree(join(root, "live"), { "button.tsx": "export {}\n" });
  const generated = tree(join(root, "gen"), {
    "button.tsx": "export {}\n",
    "extra.tsx": "export {}\n",
  });
  assert.deepEqual(compareRegistries(live, generated), ["extra file extra.tsx"]);
  const missing = tree(join(root, "missing"), {});
  assert.deepEqual(compareRegistries(live, missing), ["missing file button.tsx"]);
  rmSync(root, { recursive: true, force: true });
});
