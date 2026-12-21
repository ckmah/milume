# inspect-cube

Inspect is a panel tab. Entering it (**I** or the Inspect radio) keeps the rail
and panel in place and opens the Inspect tab. A fixed 300 µm window square
follows the cursor; a click, or a press that is dragged and released, places it
(no selection) and opens the **immersive cube**: a `role="dialog"` named "Cube"
that fills the plot area on a transparent canvas. The camera starts top-down on the placed square and eases pitch, orbit, target, and zoom into the settled Iso pose (pitch 35, orbit 45). The 2D map fades fully out while the cube is open. Armed Inspect shows only the placement square. At rest there is no wireframe, no coloured axes, and no tick labels; the corner XYZ triad stays. The core is full opacity with a wide vignette outside it. It shows the window coarse from
the cache first, then level 0 (full resolution), with labels on, drawn as filled
cell bodies, and a colouring that follows the category panel's focus. Shift+drag
(or the tab's **Move** tool) pans the live window in XY from inside the cube.
One Esc, or **Exit Inspect** on the Inspect tab, closes the cube and leaves
Inspect for the tool used before.

**Spec:** `frontend/e2e/landmarks/landmarks-volume.spec.ts` — `"Landmarks inspect cube"` describe block
(`E2E_HARNESS=landmarks-volume`, run via `npm run test:e2e:landmarks`). Issue #383 idle regressions:
`frontend/e2e/landmarks/landmarks-cube-idle.spec.ts` — `"Landmarks cube idle renders (#383)"`. Issue #476 display redraws:
`frontend/e2e/landmarks/landmarks-display-redraw.spec.ts` — `"Inspect display redraws (#476)"` (volume harness only).

**Kernel comm (Python side only):** `frontend/e2e/marimo/landmarks-inspect.spec.ts` loads `demos/landmarks.py` on a real kernel and checks the comm image store and DataView decode; no UI gestures. Inspect UI is verified in the harness spec above.

**Design:** [`docs/specs/2026-09-25-landmarks-inspect-cube-design.md`](../../../docs/specs/2026-09-25-landmarks-inspect-cube-design.md) · [`docs/specs/2026-09-26-inspect-preview-dock-design.md`](../../../docs/specs/2026-09-26-inspect-preview-dock-design.md) · [`docs/specs/2026-10-02-inspect-immersive-cube-design.md`](../../../docs/specs/2026-10-02-inspect-immersive-cube-design.md) · [`docs/specs/2026-10-03-inspect-rework-design.md`](../../../docs/specs/2026-10-03-inspect-rework-design.md) · [ADR 0006](../../../docs/adr/0006-landmarks-hosts-volume-cube.md)

## Sub-features

The context region (a coarse, dimmed region around the window) was removed 2026-10-03; see [`2026-10-03-inspect-rework-design.md`](../../../docs/specs/2026-10-03-inspect-rework-design.md). The cube shows only the window.

### Inspect tab

- Entering Inspect keeps the rail (`getByRole("toolbar", { name: "Drawing tools" })`) and the panel. The panel selects the Inspect tab (`data-testid="context-inspect-toolbar"`, `chrome/inspect-tab.tsx`). The swap follows `mode === "inspect"`, not the cube
- **Armed** (`data-state="armed"`, no cube open): **Exit Inspect** · "Inspect" · hint "Click to place" · camera `Top | Iso | Side` · **Move** · **Reset view**. Image, Labels, and Slice sit inline below that row
- **Open** (`data-state="open"`, the cube shows): Exit Inspect · "Inspect · {n} µm" · status chip · **Save window**
- Status chip (`data-testid="inspect-status"`, `role="status"`, `data-state="refining|ready|error"`): mounted for the whole open session, including at rest. "Refining" while a level loads or the panned or moved window has not settled. At `data-state="ready"` the chip is empty and `sr-only`. A window holding none of the volume shows "Outside the volume". Closing the cube resets the load to refining
- **Exit Inspect** closes the cube and sets `mode` back to the tool used before Inspect (default `select`). Leaving Inspect any other way (another tool, Python setting `mode`) also closes the cube
- Keyboard focus survives the swap: if the leaving control held focus, it moves to **Exit Inspect** on entry and to the restored tool's checked radio on exit
- Esc: with the cube open, Esc closes it and leaves Inspect. Esc in an open palette menu closes only that. Esc that ends a press on the map only ends the press
- **Save window** first calls the engine's `setInspectWindow(inspect_cx, inspect_cy, inspect_size_um)` from the model, then `saveInspect()`. While the live window equals a saved entry's window the button reads **Saved**, disabled, `data-saved="true"`

### Placing and the cube

- Hover in Inspect draws the window square with no model writes, a fixed 300 µm side at any zoom (`hover` events carry `sizeUm: 300` and `sizePx = 300 × 2 ** zoom`); a click places the window (`inspect_size_um = 300`) and opens the Cube dialog, with no selection
- The cube opens on mouse **release** (the engine's `release` event), not on press: a press-and-drag moves the window (`inspect_cx` changing) with no cube, and the cube opens at the release point. A press always moves the live window, never a saved entry; the Escape / lost-release / blur ends of a press (below) open nothing
- The press's drag and release are heard on `window`: releasing over the chrome or outside the widget ends the press and saves the window where it is; Esc, a move with no button held (a lost release) or the page losing focus also end it
- A drag on the map slides the window live with the cube closed; moves save `inspect_cx`/`inspect_cy` at most every 40 ms and the release saves the final position and opens the cube there
- The Inspect cube (`role="dialog"`, `aria-label="Cube"`, `z-index` 21) is full-bleed over the plot area (its box matches `.landmarks__body`, or the whole widget in fullscreen) on a transparent canvas. The 2D map fades to opacity 0 while the cube is open. There is no hover preview card. The start frame is top-down and matches the placed square within 2 CSS px; pitch, orbit, target, and zoom then ease into the settled Iso pose over about 700 ms (`--ease-out`). Under `prefers-reduced-motion` the end frame shows at once. Esc and Exit Inspect reverse the tilt, then fade the map back in. The rail, Inspect tab, minimap, and depth rail stay put
- The cube shows the preview level from the shared chunk cache first, then the fine level. The dock budget is `WINDOW_VOXEL_BUDGET` (64 Mi voxels, `data-budget="67108864"`), never unlimited. The harness `?budgets=<preview>,<dock>` still forces a split on the toy pyramid (`data-level`, `data-refining="true"` while loading); reopening an already-loaded window reads every chunk from the cache, with no new chunk requests
- Camera: orbit (plain drag) around the window; zoom-out stops 2 steps below home. Opening lands on Iso pitch 35. **Top view** returns to pitch 90, **Oblique view** to pitch 35, **Side view** to pitch 0. **Reset view** returns to the top-down home framed to the window; a preset click frames the window as that preset's home view (`reframeOnPreset`)
- Resting view (`data-frame="off"`, `data-slice-count="0"`): no wireframe, no coloured axes, no tick labels. The corner triad (`getByLabel("Axes")`) stays. `data-vignette="on"`. Inspect never shows points (`data-points="0"`). `data-settled` stays false until the tilt is `open` and the fine level has settled
- An XYZ axis legend (`getByLabel("Axes")`, bottom-right of every cube view, `pointer-events: none`) shows each data axis projected by the camera; `data-axes` = each axis's screen angle (degrees, counter-clockwise from the right), `data-lengths` = projected lengths (0–1). Top-down: `data-axes="0,-90,0"`
- The user's non-hidden landmarks (`engine.getLandmarkGeometry()`; `subscribeLandmarks` fires on change) are drawn in the cube on the stack's top face, clipped to the live window; `data-overlays` on `.volume-cube__view` = the clipped feature count
- The immersive Inspect cube does not draw cell scatter points (issue #423): `data-points` on the dock `.volume-cube__view` stays `0`; there is no Points layer on `context-inspect-toolbar`. The 2D map still uses points vs raster from the View CTA
- The Landmarks-hosted cube has no category legend — the right panel's category list already shows it
- No 3D image (`LandmarksWidget(adata)`, or a SpatialData without one): the Inspect tab still opens and the square still places (`data-testid="context-inspect-no-volume"`, "No 3D image: build the widget from a SpatialData with a 3D image"), no cube opens, `saveInspect()` saves nothing, and Esc or Exit leaves Inspect

### Pan the live window (inside the cube)

- **Shift+drag** in the cube pans the live window in XY; a plain drag orbits. The bar's **Move** tool (hand icon, `aria-pressed`, `data-pan-mode="true"` on `.volume-cube__view`, grab cursor; `data-panning="true"` and a grabbing cursor while dragging) makes a plain drag pan. Move is disabled while the cube is closed and turns off when it closes
- The cube host catches the press in the capture phase, so the orbit controller never sees a pan: the camera stays (`data-axes`, `data-pitch`, `data-zoom` unchanged). A pointer delta maps to µm on the XY plane through the camera target (`volume-cube/pan.ts`); the tissue follows the pointer (drag right → `inspect_cx` decreases top-down; drag down → `inspect_cy` decreases), and the distance scales with the drag
- The centre is clamped to the volume's XY extent. `inspect_cx`/`inspect_cy` are written (`engine.moveInspectWindow`, the map's square follows) and saved at most every 40 ms, with a final save when the pan ends: on release, on a move with no primary button (a lost release), on blur, or when the cube closes mid-drag (Esc, a tool key). Other pointers' moves and releases are ignored. The cut's settle commit then writes `volume_cut` as after a map drag. The loaded tissue slides (`data-pan`), then the fine level for the new window swaps in (`data-pan="0,0"`)

### Labels as filled cell bodies

- Labels are **on by default** (`showLabels` in `use-cube-settings.ts`): a store with labels opens the cube showing its cells, with no trip to Adjust. Show labels off hides them (`data-labels="off"`)
- Outline voxels lie on each label's **2D footprint boundary** (union over z, encoded in `encodeLabels` on the CPU). The ray accumulates them per voxel: footprint shell at `min(cellAlpha × 2.5, 1)` (opaque along thickness), fill at `cellAlpha × 0.75` (~0.45 at default). Z cuts and side views show the shell against softer interior fill.
- Colouring is one of three kinds (`CellColoring` in `cell-lut-extension.ts`, decided by `cubeCellColoring` in `landmarks/cube-highlight.ts`), mirrored as `data-coloring="instances|groups|expression|off"`:
  - **`instances`** — no active category (and no gene selection): every cell takes its own hue from its label id, so a whole segmentation reads at once. Hues step by the golden ratio's fractional part (`HUE_STEP`) at `INSTANCE_SATURATION` 0.72
  - **`groups`** — category mode, or the genes tab before any gene is picked: each group's cells in the category colour, every other cell in the shared neutral `OTHERS` (`#d4d4d4`, alpha 0.4, or `behindGroups` 0.12 while a group is coloured). The neutral is achromatic on purpose: the orange it replaced (`#f97316`) sat 3.6° from tab10's `#ff7f0e`, which `default_categorical_palette` hands out second, so two categories were enough for an uncovered cell to read as a category one
  - **`expression`** — one or more `active_genes`: each label's colour matches the 2D map gene blend (`milume/static/gene-expression-blend.js`, used by `blendGeneColors` in `landmarks.js` and the cube LUT via `gene-expression-colors.ts`). The right dock's genes tab is the picker; `PlotChannelLegend` / `genes-channel-legend` is the range key
- Category colouring follows focus: nothing focused colours every cell in the window by the active category, a focused category colours only its cells, a focused Selection colours its cells by category, a hidden focused Selection colours none (`groups: []`, every cell neutral). Gene expression uses the same focus filter

### Inspect tab settings

- The Inspect tab (`data-testid="context-inspect-toolbar"`, row `context-toolbar-l1`) shows while in Inspect with a 3D image, before a window is placed too: `Top | Iso | Side` (radios "Top view", "Oblique view", "Side view") · **Move** · **Reset view**. Image, Labels, and Slice sit inline. There is no Cross-section slider section and no loading bar.
- **Image** (`data-testid="adjust-image"`): Show image (`Switch`, default on), Image projection (`Additive` | `MIP`), Palette, Contrast, Image alpha, Image gamma, Reset image
- **Labels** (`data-testid="adjust-labels"`): Show labels (`Switch`, default on, disabled with no labels), Label opacity, Reset labels
- **Slice** (`data-inspect-slice`): presets Single, Slab, and Cutaway; Off and Reset when slicing is active; plane pills `1`, `2`, `+` with inline Flip and remove; one Snap to axes switch. Cutaway is the two-plane cutaway preset. Oblique planes live in internal slice state. `inspect.cut` and `volume_cut` stay `[]` or six µm numbers. An active plane cuts hard through the volume and the label meshes. At rest the gizmo shows only the intersection outline. Hover or drag fades in a feathered rectangular ruler plane.
- **Face plates.** At rest the plates are hidden. While no slice plane is visible, hovering a face fades a plate in and the cursor becomes grab; a drag uses grabbing. A press on the plate moves that edge (`onCutLive`, then `onCutCommit` on release). Orbit stays everywhere that is not a grabbable face. Shift-drag and the Move tool still pan. While the face is near, hovered, or dragged, a glass chip (`[data-cut-range]`, `landmarks-float`) reads the axis range and follows the cut. A visible slice plane hides the plates and the chip, so the ruler plane is the only cut chrome. `.volume-cube__view` carries `data-cut-anchors`, `data-cut-centers`, `data-cut-near-anchors`, `data-cut-face`, `data-cut-dragging`, and `data-outside="open|cut"`. An inset cut is a hard clip and draws the white inset box. Untouched outer boundaries keep the soft vignette
- Projection is per layer (`imageMode` / `labelMode`, client-local; `data-image-mode` / `data-label-mode` on `.volume-cube__view`, both `additive` by default). The ray draws that mode, including a thin single-channel stack. Image Additive accumulates samples; image MIP takes the maximum and is drawn opaque, so Image Alpha acts as brightness there. Labels Additive accumulates cell samples front to back; labels MIP takes the single strongest one. Labels composite over the image in every combination. A toggle changes uniforms only (one shader, no recompile). Show image (client-local `showImage` → `VolumeCube` `showImage`): off, the image drops from the ray (no refetch); labels still draw, and with both off the cube is an empty frame. `data-image="on|off"` on `.volume-cube__view`.
- Cuts render live and commit `volume_cut` on release; X/Y are window-relative (an untouched/open edge tracks the window as it moves) while Z is absolute. An open Z (`volume_cut` set to `[]` from Python) shows the stack's edges in the Z readout, never ±Infinity. `volume_cut` also commits once, ~250 ms after a window move or pan settles, only while the cube is open

### Docks

- Entering Inspect keeps the panel pinned and selects the Inspect tab (`data-tab="inspect"`). The user can still open Layers or Explore while Inspect stays active. Leaving Inspect restores the tab that was selected before Inspect. While the cube is open, Save and Exit stay on the Inspect tab

## How to get to it (user POV)

`w = LandmarksWidget(sdata)` where `sdata` is a SpatialData with a 3D image on
the same grid as its labels (see [`docs/adr/0006-landmarks-hosts-volume-cube.md`](../../../docs/adr/0006-landmarks-hosts-volume-cube.md)).
Press **I** or click the cube icon: the panel opens the Inspect tab and the
window square follows the cursor, a fixed 300 µm at any zoom. Click to place
it and open the **Cube** over the plot (or press, drag to position, and
release). Shift+drag in the cube (or turn on **Move**) to slide the window
across the tissue; plain drag orbits, and a drag on a cut-face plate moves
that cut. **Save window** on the Inspect tab keeps it as an inspect selection.
The Inspect tab holds the camera, Move, Reset view, Image, Labels, and
Slice. Esc or × leaves Inspect. Focus a category or Selection on
Layers to colour the cube.

## Driving it with Playwright

```ts
await bootLandmarksVolumeHarness(page);
await page.getByRole("radio", { name: "Inspect", exact: true }).click();
const tab = page.getByTestId("context-inspect-toolbar");
await expect(tab).toHaveAttribute("data-state", "armed");
const box = await canvasBox(page);
// The cube opens on mouse release: a click (down + up) opens it, and a
// press, drag and release opens it at the release point.
await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);

const cubeWindow = page.getByRole("dialog", { name: "Cube" });
await expect(cubeWindow).toBeVisible();
await expect(page.getByTestId("inspect-status")).toHaveAttribute("data-state", "ready");
const view = cubeWindow.locator(".volume-cube__view");
await expect(view).toHaveAttribute("data-channels", /1|2/);
```

Pan, cuts and the highlight:

```ts
// Shift+drag in the cube pans the live window (the spec's `dragCube` helper).
await page.keyboard.down("Shift");
await page.mouse.move(cx, cy);
await page.mouse.down();
await page.mouse.move(cx + 80, cy, { steps: 4 });
await page.mouse.up();
await page.keyboard.up("Shift");
await expect.poll(async () => Number(await getModel(page, "inspect_cx"))).toBeLessThan(cx0);

const bar = page.getByTestId("context-inspect-toolbar");
await bar.getByRole("radio", { name: "Single" }).click();
await expect(view).toHaveAttribute("data-slice-count", "1");
await expect(view.locator("[data-cut-plate]")).toHaveCount(0);

await setModel(page, { selected_kind: "type", selected_index: 0 });
await expect(view).toHaveAttribute("data-highlight", "1");
```

Labels, the image and the projections sit inline on the Inspect tab. Labels
are on when the cube opens, so a test that needs them off asks for that state
rather than flipping the switch (the spec's `setShow`):

```ts
await expect(view).toHaveAttribute("data-labels", "on");
await expect(view).toHaveAttribute("data-coloring", "groups");

await expect(bar.getByRole("switch", { name: "Show labels" })).toBeChecked();
await bar.getByTestId("adjust-image").getByRole("radio", { name: "MIP" }).click();
await expect(view).toHaveAttribute("data-image-mode", "mip");

// No category to colour by: every cell takes its own hue from its label id.
await setModel(page, { active_category: "" });
await expect(view).toHaveAttribute("data-coloring", "instances");
```

Helpers: `bootLandmarksVolumeHarness`, `canvasBox`, `getModel`, `setModel` (all
in `frontend/e2e/helpers.ts`); the spec's own `openCubeAtCentre`, `moveWindow`,
`dragCube`, `openAdjust`, `openCross`, `setShow`, `save`. Pixel measurement:
`brightPixels`, `categoryPixels` (category hue counts plus a `flat` unsaturated
counter in one shot), `newCategoryPixels` (the hues a second shot added),
`newHueClusters` (10° hue buckets present only in the second shot),
`ringVsCore`. Selectors:
`getByRole("radio", { name: "Inspect", exact: true })`,
`getByTestId("context-inspect-toolbar")` (`getByRole("button", { name: "Exit Inspect" | "Save window" })`),
`getByTestId("inspect-status")`, `getByRole("dialog", { name: "Cube" })`,
`.volume-cube__view` inside the dialog,
`getByTestId("adjust-image" | "adjust-labels")`, `[data-inspect-slice]`.

Model keys: `mode`, `inspect_cx`, `inspect_cy`, `inspect_size_um`, `volume`,
`volume_cell_rows`, `volume_cut`, `selections` (`type: "inspect"` entries).

**Proof**

Inspect tab and Esc:

- Functional: `"entering Inspect keeps the rail and opens the Inspect tab; Exit restores it"` — Drawing tools stay on the rail, the Inspect tab is `data-state="armed"` with the hint; Exit leaves `inspect`.
- Functional: `"the Inspect tab shows Refining then Ready, with Save and Exit"` — open state, chip `ready`, Save enabled; Exit closes the cube.
- Functional: `"the status chip reads Refining while a level loads"` (`?budgets=2000,20000`) — `refining|ready` then `ready`; exit, re-enter and reopen: it starts over and settles again.
- Functional: `"a window outside the volume reads as an error on the chip, not Ready"` — `setModel` moves the window to (10000, 10000): the canvas reads "Inspect window is outside the volume" and the chip is `data-state="error"` with "Outside the volume"; moved back inside, it reads `ready`.
- Functional: `"one Esc closes the cube and exits Inspect"` — one Esc removes the dialog and leaves Inspect.
- Functional: `"Esc reverses the tilt and returns to the map"` — Esc sets `data-tilt="exiting"` and removes the cube.
- Functional: `"Inspect shows no loading bars and Slice appears after the cube reports ranges"` — opening Inspect shows no `cube-load-immersive` or `inspect-cross-load`, and the Slice presets appear once the cube reports ranges.
- Functional: `"open cube fades the 2D map out and lands on Iso pitch"` — after the tilt, `data-pitch` is 35 and the plot host opacity is 0.
- Functional: `"oblique presets, axis snap, and inspect.cut stay compatible"` — Slab and Cutaway set two planes; Snap to axes writes `data-slice-snap`; Single snaps to an axis normal and hides `[data-cut-plate]`; `setModel` `volume_cut` still cuts; Reset slice clears the planes.
- Functional: `"Exit and Esc go back to the tool used before Inspect"` — Move → Inspect → Exit gives `move`; Probe → Inspect → Esc gives `probe` with its radio checked.
- Functional: `"keyboard: the swap keeps focus in the widget, and Esc from focus alone leaves Inspect"` — pointer outside the widget; Space on the focused Inspect radio enters, focus is on Exit Inspect; Enter exits with focus on Select; again with Esc; a second Esc is harmless. Relies on the engine letting keyboard-focused controls take Space/Enter (see [pointer-or-select-modes](pointer-or-select-modes.md)).
- Functional (default harness, `landmarks.spec.ts`): `"Inspect without a 3D image places the square and opens no cube"` and `"Inspect without a 3D image: Esc leaves it for the tool pill"`.

Placing, the cube and Save:

- Functional: `"hover shows the window square without model writes; click opens the cube"` — hover writes nothing; a click sets `inspect_cx`, opens the Cube dialog, the Inspect tab shows "… µm", `selections` stays empty and there is no Selections row; Esc closes it.
- Functional: `"a drag moves the window with the cube closed; the cube opens on release"` — mid-drag `inspect_cx` has changed and there is no Cube dialog; the cube appears on mouse up.
- Functional: `"the cube fills the plot area and Esc returns to the map"` — the dialog's box covers `.landmarks-shell__plot` (within 2 px), and Esc removes the dialog.
- Functional: `"the square is a fixed 300 µm at any zoom"` — `getInspectOverlay().sizeUm` stays 300 across a zoom step; `hover` events carry `sizeUm: 300` and `sizePx = 300 × 2 ** zoom`; a click writes `inspect_size_um = 300` and the Inspect tab reads "300 µm".
- Functional: `"Save creates an inspect selection of the points in the 300 µm square"` — `saveInspect()` is `null` before a placement; after one (with a Z cut), Save makes `selections[0]` a `type: "inspect"` selection, `window` = `{ cx, cy, size_um: 300, cut: volume_cut }`, `point_indices` matching a linear scan (2 of the 3 toy cells); focus moves to it, a `commit` event fires, and its Selections row is `aria-current="true"`.
- Functional: `"the dock's Save adds one selection and row, then reads Saved until the window moves"` (`?window=100`) — Save adds one entry and one row and turns into a disabled "Saved" (`data-saved="true"`); a move re-enables it and a second Save adds a second row; clicking row 1 restores its window, so the button reads "Saved" again.
- Functional: `"Save right after a move stores the new window's cut"` (`?window=100`) — with an X trim, a move and a Save in one task (inside the ~250 ms settle): the entry's `window.cut` keeps the trim at the new window's edge, its open low edge is the volume's (0), and `volume_cut` equals it.
- Functional: `"Save after Python moves the window saves the new window, not a stale one"` — `setModel` writes `inspect_cx`; Save is still enabled and the entry's `window.cx` is the new value.
- Functional: `"presses move the live window, never a saved entry"` — a press inside the saved square moves only `inspect_cx`; the entry is unchanged after the cut's settle commit.
- Functional: `"a drag on the map slides the window; the cube reopens on release at the new window"` (`?window=100`) — with the cube closed (Esc) a drag moves `inspect_cx`; on release the cube reopens, refines and settles at `data-pan="0,0"` with the engine's placed window at the new `inspect_cx`.
- Functional: `"a quick drag saves the final window position on release"` — press, move and release inside one task (within the 40 ms save throttle) still save the final `inspect_cx` (`change:inspect_cx`), and the cube opens.
- Functional: `"a release over the chrome ends the press; Esc, a lost release or blur end it too"` — a release over the Inspect tab saves the last position, adds no selection and opens the cube; after Esc between press and release (mode stays `inspect`, pill armed), a buttonless move, or a window `blur`, later moves drag nothing and the cube stays closed.
- Functional: `"the dock shows the coarse level first, then refines"` (`@isolated`; an init script records every `data-level` the cube view is given from its first render) — a coarser level is shown before a finer one, and `data-refining` returns to `"false"`.
- Functional: `"reopening the same window reads every chunk from the cache"` — closing and reopening the same window fires no `/s\d+/c/` chunk requests.
- Functional (#383, `landmarks-cube-idle.spec.ts`): `"settled cube stays idle for 2000ms with zero deck renders"` — after `waitForCubeSettled`, `window.__volumeCubeRenderCount` stays 0 for 2 s.
- Functional (#383): `"Image layer menu opens within 1000ms with at most one deck render"` — right-click `layer-toggle-image` until `adjust-image` is visible: ≤1 render and <1 s wall time.
- Functional: `"leaving Inspect closes the cube and frees the map; Esc from its chrome closes it"` — Exit closes the cube and the bar, `mode` is `select`, and the map is the top hit at the canvas centre; back in Inspect the cube stays closed; Esc with focus in the bar closes the cube (pill armed) and a second Esc exits; Esc after clicking into the cube closes it; Python setting `mode` closes it too.
- Functional (#423): `"Inspect cube never draws scatter points; toolbar has no Points control"` — with `render_mode: "points"`, the bar has no `layer-toggle-points`, every toolbar interaction keeps `data-points="0"`, and the points/raster switch does not enable scatter in the cube.

Pan:

- Functional: `"shift-drag in the cube pans the live window; plain drag only orbits"` (`?window=100`) — a plain drag changes `data-axes` and leaves `inspect_cx`; a Shift+drag right (Top view) lowers `inspect_cx`, never orbits, the map's placed square follows, the chip reads `refining` at least once (a MutationObserver on `inspect-status`) and settles back to `ready`, and the cube settles at `data-pan="0,0"` with pitch and zoom unchanged.
- Functional: `"a pan saves its last move on release, and when Esc closes the cube mid-drag"` (`?window=100`) — synthetic Shift pointer events in one task (the second move inside the 40 ms throttle): after the release the saved `inspect_cx` (`change:inspect_cx`) equals the live one; pressed and moved without a release, then Esc closes the cube: the saved value equals the live one too.
- Functional: `"a pan follows only its own pointer and ends on a move with no button held"` (`?window=100`) — another pointer id's move and release leave `inspect_cx` and `data-panning="true"`; a buttonless move ends the pan (`data-panning="false"`) and a later move pans nothing.
- Functional: `"the Move tool makes a plain drag pan; the distance scales with the drag"` — Move is `aria-pressed="true"` and `data-pan-mode="true"`; a drag twice as long pans 1.7–2.3× as far; a horizontal drag leaves `inspect_cy`, a downward one lowers it; no orbit; Esc closes the cube and Move reads `aria-pressed="false"`.
- Functional: `"panning clamps the window centre to the volume"` — repeated drags stop `inspect_cx` at 0 (the toy volume's edge); `inspect_cy` stays inside 0–256.

Label defaults and projections:

- Functional: `"the cube opens showing the cells, with no trip to Adjust"` — a freshly opened cube reads `data-labels="on"` and `data-label-cells="3"` before anything is clicked, the Inspect tab's `Show labels` switch is already checked, and turning it off gives `data-labels="off"`.
- Pixels: `"labels draw as filled bodies: a cell's core is coloured, its rim brighter"` — image off, labels on, a 2 µm Z slab through the toy cells (`volume_cut [0,256,0,256,31,33]`): rim pixels > 0 and core pixels > 0.25 × rim (measured on this slab: `CELL_FILL` 0 gives 0.07, 0.35 gives 0.29). The whole cube cannot show this — the shader's `cells.a >= 0.95` break saturates on surface voxels alone — so the assertion needs the cut.
- Pixels: `"with no category to colour by, every cell takes its own hue"` — clearing the active category flips `data-coloring` from `groups` to `instances`; `newHueClusters` (10° buckets over 1000 px that are in the after shot and not the before, so the axis legend's own green stays out) is exactly `[80, 220, 300]`, one new hue per toy cell, and both category hue counts fall below a tenth of their grouped baseline.
- Pixels: `"a cell outside the focused category is neutral, never another category's colour"` — focusing `type1` drops type0's hue below a tenth of its unfocused count, keeps type1 above 200 px, and adds over 2000 unsaturated (`flat`) pixels: the uncovered cells are achromatic, so no hue tolerance can read them as a category.
- Pixels: `"with Labels on each toy cell renders in its category colour in the dock"` (`@isolated`, `?window=100`, centre (130.5, 170.5): cells 2 and 3 only, `data-label-cells="2"`) — in the default Additive/Additive, > 200 type1-blue and > 200 type0-orange pixels appear when labels turn on, orange right of and above blue (an X or Y flip fails); the odd 101-voxel box checks unaligned R8/RG8 rows (`texStorage3D` widths contain 101) and `data-image-format="r8unorm"`. A local/global label-index mix-up changes the colours.
- Pixels: `"each toy cell keeps its category colour with Image MIP, under Labels Additive and Labels MIP"` — same window; Image MIP + Labels Additive (the preview's look) and Image MIP + Labels MIP (saturation cutoff 0.12; one cell sample at 0.9 × 0.6 is pale over the image MIP) both keep > 200 pixels per category in the right places.
- Functional: `"highlight follows focus: everything, a category, a Selection"` — also checks `data-coloring="groups"`, `data-label-format="rg8"` and `data-label-cells="3"`.
- Functional: `"the hosted cube has no category legend"` — `getByLabel("Highlighted cells")` has zero count.
- Pixels: `"Show image off hides the image in the dock and the preview; labels still draw"` (`?window=100`) — `data-image` `on` → `off`; under a quarter of the bright pixels; labels on adds > 200 category pixels; the preview reads `data-image="off"` and `data-labels="on"`.

Inspect tab settings:

- Functional: `"the Inspect tab holds view options, layer switches, and inline settings"` — Move, Reset view, Show image, Show labels, and Palette sit on the Inspect tab.
- Functional: `"Inspect tab settings stay in the panel and do not cover the cube"` — at 900×520 the Inspect tab's right edge stays left of the cube.
- Functional: `"layer menus: Image and Labels each have a Reset; bar toggles stay when Reset runs"` — each Reset restores its own sliders and leaves the Show switches.
- Functional: `"the Inspect tab shows before a window is placed; layer settings are inline"` — the tab shows with no cube; Top view works without the cube.
- Functional: `"inspect toolbar: presets, MIP, palette, alpha/gamma, committed Z cut"` — Oblique reframes (`data-zoom` changes); Image MIP, viridis, gamma and alpha are uniforms only (`data-channels` stays 1); a Z cut commits `volume_cut[5] = 54`.
- Functional: `"dragging a volume face commits that cut and hides tissue outside the cut"` (`?window=100`) — Side view, an open cube still draws plates (`[data-cut-plate]`). A drag from the plate centre sets `data-cut-dragging`; `volume_cut[5]` drops and `data-outside` becomes `ghost`.
- Functional: `"a palette change before placing reaches the dock"` — viridis picked on the Inspect tab before placing: the cube reads `data-palette="viridis"`. Armed Inspect shows the placement square and no `inspect-preview`.
- Functional: `"partial cut survives Esc, a map move, and cube reopen"`, `"partial X and Y cuts keep their place in a moved window; open edges stay open"`, `"Python's inspect and volume_cut writes are followed, never written back"`, `"a Z-only cut leaves X and Y whole for any window, edge windows too"` — the cut's window-relative X/Y, Python writes adopted and not echoed (`volume_cut = []` shows Z as `0–64 µm`, never Infinity).

Camera and overlays:

- Functional: `"the cube opens top-down; an axis legend turns with the camera"` — Top view is checked on open; the legend reads `0,-90,0`; a drag changes `data-axes` and unchecks Top; Reset view restores it.
- Functional: `"the camera dips 45° below level, not further"`.
- Functional: `"a camera preset chosen before the dock's first frame is kept"` — with the volume's requests held 400 ms, Oblique clicked while `data-zoom=""` ends at `data-pitch="35"`; closing and reopening keeps Oblique.
- Functional: `"a preset picked on the bar before placing is the dock's first view"` — Oblique before placing: the cube opens at `data-pitch="35"`.
- Functional: `"landmarks crossing the window are drawn in the cube; ones outside are not"` and `"a window inside the volume draws only the landmarks crossing it, top edge included"` — `data-overlays` counts in the cube and the preview; a Y flip fails the second.

Docks:

- Functional: `"Inspect keeps the pinned panel and selects the Inspect tab"` — the panel stays open, `data-tab` is `inspect`, and leaving Inspect restores Layers.
- Functional: `"peek tabs and docks float over the open cube; focusing a category there recolours it"` — with the cube open, Save and Exit stay the top hit; focusing `type1` on Explore sets `selected_kind` `"type"` and `data-highlight` goes from 2 to 1.
- Visual: no dedicated named anchor (functional asserts cover the Inspect tab, dialog and docked chrome); reuse `rest`/`selection-neighborhood` conventions if a screenshot is added later.

## Gotchas

- The `.volume-cube__view` inside `getByRole("dialog", { name: "Cube" })` carries the full `data-*` mirror (`data-channels`, `data-image-format`, `data-label-format`, `data-label-cells`, `data-image-mode`, `data-label-mode`, `data-pan`, `data-pan-mode`, `data-panning`, `data-palette`, `data-image-gamma`, `data-highlight`, `data-coloring`, `data-image`, `data-labels`, `data-level`, `data-refining`, `data-overlays`, `data-zoom`, `data-pitch`, `data-cut-face`, `data-cut-near`, `data-cut-dragging`, `data-cut-anchors`, `data-cut-centers`, `data-cut-near-anchors`); scope selectors to the cube under test.
- The cube covers the map while open, so a test that presses or drags on the map closes it first (Esc; an open panel takes the first Esc), then drags; the release reopens the cube (`moveWindow` in the spec). A hover over the map with the cube open reaches nothing.
- In Inspect the rail keeps the tool radios. Leave with Exit Inspect or Esc, or `setModel(page, { mode })`.
- `Move` on the Inspect tab (a toggle button) is not the rail's Move radio (`getByRole("radio", { name: "Move" })`).
- Tests share one page per worker (`frontend/e2e/fixtures.ts`): a test with `page.addInitScript` must be tagged `{ tag: "@isolated" }`.
- `VolumeCube` is lazy-loaded on first cube open in the dev harness (the dialog shows "Loading cube…" briefly); the built `landmarks.mjs` inlines it, so Viv ships with every Landmarks widget.
- `volume_cut`'s open X/Y edges are written as the volume's extent, not the window's — assert against the volume bounds, not `inspect_cx ± inspect_size_um/2`, when an edge is untouched.
- The toy SpatialData harness places three cells (labels 1-3) at fixed µm coordinates in a 256 µm volume, so the 300 µm window holds all of it; tests that need a window moving inside the volume (cuts, pans, snapshots, preview) reload with `?window=100` (harness only: `LandmarksView`'s `inspectWindowUm` → `mountEngine`) — see the spec file's header comment.
- The fitted zoom frames the cells, not the volume (~6.5 px/µm on the toy): a 300 µm square is wider than the canvas there; zoom out (`zoomBy(-1)`) to click off-centre points.
