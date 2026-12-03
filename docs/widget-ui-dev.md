# Widget UI dev — quick reference

Notebook-free harness for Landmarks chrome + canvas. UI changes are verified here (including the simulated-molab harness specs); UI PRs do not require marimo. marimo e2e (`frontend/e2e/marimo/`) is only for Python API and kernel interactions.

## Cloud agent modes

Custom modes load from `.cursor/skills/<name>/SKILL.md`.

- `custom_mode: "poteto-mode"` builds. The skill is Lauren Tan's pstack, vendored under `.cursor/skills/` (MIT, SHA in `.cursor/skills/PSTACK_VERSION`). Model lines read `.cursor/rules/pstack-models.mdc`.
- `custom_mode: "milume-review"` reviews. It scores the kickoff checklist against the diff. It does not run the suite, edit, push, or comment.

## Chrome iteration (no notebook)

```bash
cd frontend && npm run dev:landmarks
```

Open http://localhost:5173 — mock traitlet state from `frontend/dev/fixture.json`.

Edit under `frontend/src/widgets/landmarks/` (`chrome/`, `LandmarksView.tsx`, `landmarks.css`, …). Vite HMR reloads on save.

Refresh mock data after Python traitlet changes:

```bash
cd frontend && npm run dev:fixture
```

## Panel spacing feedback (no DOM vocabulary needed)

Pick any row or section in the harness preview (or say “too tight on the right”, “black bars”, “text clipped”). Agents follow [`.cursor/rules/panel-grid-feedback.mdc`](../.cursor/rules/panel-grid-feedback.mdc): they map the pick or plain text to `landmarks-panel-grid` / tokens in `tactical.css`, not ad-hoc padding on the parent you clicked. Global inset tweaks: change `--lm-panel-pad` or `--lm-edge-end` on `.milume-widget`. Regression: `npx playwright test e2e/landmarks/panel-grid.spec.ts`.

## Widget UI design loop (impeccable)

Authority: `frontend/PRODUCT.md`, `frontend/DESIGN.md`, and `frontend/.impeccable/surfaces/landmarks-chrome.md`. Visual direction is pending a redesign issue. Chrome rebuild work follows `.cursor/skills/base-ui/SKILL.md`.

```bash
cd frontend && npm run dev:landmarks
```

Edit under `frontend/src/widgets/landmarks/`. After each edit batch, the project hook runs `impeccable` on UI files (Cursor: `.cursor/hooks.json` on Write; Claude Code: `.claude/settings.json`). It warns only and never blocks. Config and scoped ignores live in `frontend/.impeccable/config.json`.

Box agents and one-off checks:

```bash
IMPECCABLE_NO_TELEMETRY=1 .cursor/skills/impeccable/scripts/impeccable detect --json frontend/src/widgets/landmarks
```

Rendered scan (same rules as CI, needs the dev server above on port 5173):

```bash
cd frontend && DESIGN_SCAN_PORT=5173 node scripts/design-scan.mjs --ci
```

Triage every finding: fix it, or `impeccable hooks ignore-value … --reason "Agent: …"` for a narrow false positive. Do not use `ignore-rule` / `ignore-file` without Clarence.

CI runs warn-only `impeccable detect --github` plus `design-scan --ci` in the `e2e-landmarks (default)` job. One shared `dev:landmarks` Vite on port 5173 serves Playwright e2e (`E2E_REUSE_VITE=1`) and the rendered scan; the step tears down that process and asserts the port is free. Primary findings are logged but do not fail the job. The step becomes strict on primary findings after about two quiet weeks.

## Notebook integration check

```bash
cd frontend && npm run watch:landmarks
ANYWIDGET_HMR=1 uv run --group demo marimo edit demos/landmarks.py
```

Uses real AnnData and kernel sync; not a substitute for the harness, but required before release.

## Ship bundles

```bash
cd frontend && npm run build
git add milume/static/bundled/
```

CI runs the same build; consumers never need Node.

## Cheat sheet

| Goal | Command |
| ---- | ------- |
| Fast UI edits | `npm run dev:landmarks` |
| UI component harness | `npm run dev:design-system` (http://127.0.0.1:5177) |
| Refresh mock state | `npm run dev:fixture` |
| Design detect (source) | `.cursor/skills/impeccable/scripts/impeccable detect --json src/widgets/landmarks` |
| Rendered design scan | dev server + `node scripts/design-scan.mjs --ci` |
| Real data / traitlets | `watch:landmarks` + marimo demo |
| Inspect cube, real xsmall | `dev:fixture:volume-xsmall-if-missing` then `dev:landmarks-volume-xsmall` |
| Inspect cube, Pyxa small | `dev:fixture:volume-small-if-missing` then `dev:landmarks-volume-small` |
| Warm HF demo trees only | `cd frontend && npm run dev:prefetch:hf-demo` |
| Typecheck | `npm run typecheck` |
| Publish bundles | `npm run build` |

## Harness layout

```
frontend/dev/
├── index.html          live inject target
├── main.tsx            mounts HarnessShell (theme toggle + marimo preview)
├── design-system/      UI kitchen sink (type, actions, sliders, panels)
├── HarnessShell.tsx    notebook context wrapper
├── mock-model.ts       fake traitlets model
├── fixture.json        generated mock state
└── export-fixture.py   regenerate fixture.json
```

Design authority: `frontend/DESIGN.md`, `frontend/PRODUCT.md`.

## Authoring against a real notebook

Use anywidget file-watch HMR, not the Vite dev server:

```bash
cd frontend && npm run watch:landmarks
ANYWIDGET_HMR=1 uv run --group demo marimo edit demos/<demo>.py
```

Landmarks-with-a-cube harness (Playwright / manual, toy SpatialData with a 3D image):
`cd frontend && npm run dev:landmarks-volume`.

Real Pyxa tissue for inspect work (HF `Stellaromics/demo` `xsmall/`, not used in CI):

```bash
cd frontend && npm run dev:fixture:volume-xsmall   # once: HF download, Pyxa labels + mosaic, export zarr + JSON
cd frontend && npm run dev:landmarks-volume-xsmall
```

## PR previews

A pull request that changes `frontend/` publishes an ephemeral static build on the `gh-pages` branch, which is what GitHub Pages serves. The default toy widget harness (no real volumes) is at `https://ckmah.github.io/milume/pr/<N>/`. When `frontend/dev/design-system` is in the tree, the same preview includes it at `https://ckmah.github.io/milume/pr/<N>/design-system/`. One sticky PR comment lists the links that were built and the head SHA. Closing the PR deletes `/pr/<N>/`; a daily sweep deletes any `/pr/<N>/` whose PR is already closed.

A same-repo pull request that runs Pages also publishes the assembled site at `/pr/<N>/docs/`. The sticky comment gains a Docs link. Closing the PR and the daily sweep still delete the whole `/pr/<N>/`. Harness publish leaves `docs/` in place, and docs publish leaves the harness files in place.

The docs publish and harness previews push to the same branch. The docs publish replaces the site root and leaves `pr/` in place, including `pr/<N>/docs/`, and it removes a leftover `dashboard/` directory with the rest of the root. Preview publish, remove, and sweep only touch `pr/<N>/`. The jobs that push `gh-pages` share the lock `pages-push-refs/heads/main` and do not cancel each other. Those jobs are `publish-site`, `publish-docs-preview`, and preview publish, remove, and sweep. The path filter, the site build, and `pages-ok` queue per pull request, so one pull request cannot cancel another's `pages-ok`. The sweep deletes a directory only when the API reports that PR as `CLOSED` or `MERGED`, or returns a definite 404. Any other lookup error leaves the directory in place. The publish re-checks that the PR is `OPEN` immediately before the push and skips the push otherwise.

`cd frontend && PR_NUMBER=<N> npm run build:preview` writes that tree to `frontend/dist/preview`. `npm run dev:design-system` serves `frontend/dev/design-system` locally.

## Gotchas

| Situation | Do |
| --- | --- |
| Checking a real notebook | Rebuild bundles, then start your **own** `marimo run --headless --port <free>` (a running kernel keeps the old `_esm`). Never stop other marimo / napari processes. |
| Reading widget DOM | anywidgets render in shadow roots: query recursively through `shadowRoot`; e2e reads `data-*` state attributes (scope cube selectors to `.volume-cube__view`). |
| Timing renders in the browser pane | A hidden pane throttles `requestAnimationFrame` to ~1 Hz. Time `deck.redraw()` + `gl.readPixels`, not rAF. |
| Viv / luma shaders | All raycast samplers `sampler3D`; module name ≠ sampler name; 3D texture axes ≤ 2048; separate extension classes per mode (see `frontend/src/widgets/volume-cube/`). |
| marimo reactivity | A cell reading a UI element re-runs when it changes: define controls in the cell that displays them, or better, in the widget ([ADR 0005](adr/0005-widget-owns-rendering-controls.md)). |
| Screenshots | Linux CI only: run the `frontend-e2e` workflow with `update_snapshots=true` on the pushed branch, download the artifacts, commit them. |
| deck.gl / luma.gl versions | Pinned once in `frontend/package.json` (`overrides`) and aliased in `frontend/vite.config.ts`; each widget ships its own bundled `.mjs`. |
