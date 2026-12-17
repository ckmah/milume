// `tsc --noEmit`, plus the one registry mismatch this tsconfig rejects.
// base-mira scroll-area.tsx imports React and does not use it. The file stays
// the registry bytes. TS6133 in src/components/ui does not fail this command.
import { spawnSync } from "node:child_process";

const run = spawnSync("npx", ["tsc", "--noEmit", "--pretty", "false"], {
  encoding: "utf8",
});
const text = `${run.stdout ?? ""}${run.stderr ?? ""}`;
const lines = text.split("\n").filter(Boolean);
const ignored = /^src\/components\/ui\/.*error TS6133:/;
const kept = lines.filter((line) => !ignored.test(line));
if (kept.length) {
  console.error(kept.join("\n"));
  process.exit(run.status || 1);
}
if (run.error) {
  console.error(run.error.message);
  process.exit(1);
}
process.exit(0);
