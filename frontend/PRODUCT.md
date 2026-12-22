# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two primary audiences, treated equally:

- **Computational biologists** exploring their own spatial omics tissue datasets in notebooks — selecting regions, placing landmarks, and linking visual choices back to AnnData-backed analysis.
- **Bioinformatics engineers** building reusable analysis notebooks for a lab or platform — embedding widgets that stay in sync with Python without requiring a frontend toolchain.

Both work in Python notebook environments (marimo primary, Jupyter secondary) with AnnData as the analysis object.

## Product Purpose

Milume provides interactive notebook widgets for spatial omics exploration. Python owns analysis logic; the browser owns presentation. Named, typed traitlets keep widget state in sync with the notebook kernel so users can explore tissue coordinates, landmarks, and neighborhoods without re-running cells.

Success means a notebook user can install the package, embed a widget, and get faithful, responsive spatial interaction tied to their AnnData object — with no build step on the consumer side.

## Positioning

Notebook-native toolkit: best-in-class marimo/Jupyter widgets for spatial omics, as opposed to standalone spatial visualization apps. The product wins by being the right control surface inside the analysis notebook — AnnData-native, sync-first, and composable with the rest of a Python workflow.

## Operating Context

- **Environment:** marimo (primary) and Jupyter notebooks; widgets render in the browser within notebook cells.
- **Data model:** AnnData with coordinates in `obsm["spatial"]`, labels in `obs`, expression in `X`. Neighborhood expand runs client-side from coordinates (no required `obsp` graphs). Gene expression packs eagerly for view-only coloring. Interaction sync is landmarks and neighborhoods; other chrome state is client-local.
- **Widget types:** React/shadcn widgets (bundled ahead of time) and vanilla JavaScript widgets (shipped as source). Canvas drawing for landmarks uses deck.gl layers via `mountEngine`.
- **Development:** Widget authors work in `frontend/` and rebuild bundles; widget consumers install the published package only.
- **Demos:** `demos/landmarks.py` with a molab badge for remote execution.

## Capabilities and Constraints

**Planned removal.** The separate Inspect 3D view will be replaced by one view in which the map tilts into the volume as you zoom. Inspect ships until then; do not extend it.

**Shipped widgets**

- `LandmarksWidget` — draw landmarks on tissue coordinates (point, line, spline, shape; lasso, rectangle and ellipse are shapes). Neighborhoods are saved `{seeds, mode, k|r}` rules. Cell hits via `cells_in(name)`. A SpatialData argument is updated on every annotation change per `docs/landmarks-spatialdata-contract.md`.

**Technical constraints**

- Widget consumers must never need a frontend build toolchain; React bundles ship inside the installed package (`milume/static/`).
- k-NN / radius neighborhood expand is client-side; no precomputed `obsp` graphs required.
- Landmarks and neighborhood rules are written into the widget's SpatialData. `w.cells_in(name)` returns the obs names of a landmark or neighborhood.
- Chrome follows notebook cell width; marker radius derives from median nearest-neighbor distance.

**Terminology**

Use domain language from `CONTEXT.md` (widget, synced state, traitlet, widget consumer, widget author, landmark, selection). Avoid synonyms listed there as _Avoid_ entries.

**Undecided**

- Additional widgets beyond Landmarks (README notes more may land over time).
- Jupyter parity details relative to marimo-first development.

## Brand Commitments

- **Name:** Milume (`milume`; formerly spatial-rx)
- **License:** MIT open source
- **Author:** ckmah
- **Repository:** https://github.com/ckmah/milume
- **Voice:** Technical, precise, notebook-native; domain terms from `CONTEXT.md` are binding.

## Evidence on Hand

| Asset | Path |
| ----- | ---- |
| Landmarks demo | `demos/landmarks.py` |
| Landmarks screenshot | `assets/landmarks_widget_{light,dark}.png` |
| Demo data | [Stellaromics/demo](https://huggingface.co/datasets/Stellaromics/demo) `xsmall/` (Landmarks demo) |
| Domain vocabulary | `CONTEXT.md` |
| Colon A2 (3D DAPI mosaic + 358,173 cells, 21 clusters) | `npm run dev:fixture:colon` subsample; full store is local-only |
| Widget architecture docs | `docs/widget-packaging.md`, `docs/shadcn-frontend.md` |

Do not fabricate testimonials, case studies, benchmarks, or customer logos. Screenshots and demos are the primary visual proof.

## Product Principles

1. **Notebook-native first** — design for marimo/Jupyter cells, not standalone apps; the notebook kernel remains the source of truth.
2. **Analysis fidelity** — widgets reflect AnnData state accurately; UI never hides or replaces Python-side logic.
3. **Zero consumer toolchain** — published bundles must work out of the box for `pip install milume` users.
4. **Sync over re-run** — state crosses the Python/browser boundary through named traitlets, not opaque payloads or cell re-execution.
5. **Accessible chrome** — widget UI targets WCAG 2.1 AA for controls, labels, and keyboard paths.
6. **Data and tools first** — the tissue, cells, landmarks and neighborhoods are the content; drawing and analysis tools are the primary chrome. Visualization controls are secondary and stay folded because the defaults are good. (Confirmed by Clarence, 2026-10-29.)

## Accessibility & Inclusion

Widget chrome (React/shadcn controls, labels, sliders, accordions) must meet WCAG 2.1 AA. Canvas-based spatial drawing (deck.gl landmarks layer) is pointer-primary: lasso, rectangle, and freehand landmark geometry require pointer or stylus input on the plot. Chrome around the canvas is fully keyboard-reachable.

**Chrome keyboard paths (Landmarks)**

| Input | Action |
| ----- | ------ |
| Tab / Shift+Tab | Move focus across toolbar, docks, sliders, and menus inside the widget |
| Arrow keys on toolbar | Change interaction mode when focus is on the tool cluster |
| `[` or `]` | Collapse or show the side panel (ignored while typing in an input) |
| Shift+`\` | Toggle minimise mode (panel bodies fold to headers) |
| Escape | Close open context menus; exit transient overlays per focused control |
| F | Exit widget fullscreen when fullscreen is active |
| Arrow keys on pseudospace reorder handles | Reorder landmarks inside a pseudospace group |
| Depth rail (when focused) | Arrow keys step Z (Shift multiplies step); Escape cancels an in-progress drag |

**Shell resize** — The bottom **Resize height** control is a focusable button; it adjusts widget height with pointer drag and keeps the same focus ring as toolbar hits.

**Touch** — On coarse pointers, chrome hits expand to 44px and menu rows meet a 44px minimum height without changing the desktop layout. See `DESIGN.md` (Accessibility).

**Known gaps** — Plot pan, zoom, and region drawing do not expose a complete keyboard-only equivalent to mouse paths. Users can change modes, adjust layers, and drive analysis chrome from the keyboard while using pointer input on the map.
