# Milume

Interactive notebook widgets for spatial omics exploration. Python owns analysis
logic; the browser owns presentation. State crosses the boundary through named,
typed fields.

Point scatter, landmarks, and drafts use deck.gl orthographic
layers via `LandmarksWidget(adata, color=..., genes=...)`. AnnData is the
analysis object: coordinates in `obsm["spatial"]`, labels in `obs`,
expression in `X`. The widget holds a **reference** to the caller’s AnnData
(no `obs.copy()`, no dense copy of `X`). Gene names go to the browser at
construct; each gene's normalized sparse column loads over the `_gene_get` comm
command when it is first coloured, into a browser LRU cache (`genes=` restricts
the catalog and preloads it under 64 MiB). Chrome
follows the notebook cell width. Marker radius is derived from median
nearest-neighbor distance; opacity and default buffer are fixed or computed
from spatial extent.

Neighborhood expand (k-NN / radius) runs **in the browser** from coordinates
(spatial index). No `obsp` neighbor graphs are required or synced. Saving a
neighborhood stores the rule `{seeds, mode, k|r}`. Membership is recomputed,
never stored as an index list. Cell names come from `cells_in(name)`.

Synced on interaction: `landmarks`, `neighborhoods`, and focus. Other
chrome state is client-local; hydrate payloads (points, genes, categories,
embeddings) cross the wire at construct. Raster bin features and probe scores
are built entirely in the browser.

> **Planned removal:** the separate Inspect view will be replaced by one view in which the map tilts into the volume. This describes what ships until then.

`LandmarksWidget(sdata)` also reads a SpatialData on disk: the table's labels
element, a 3D image on the same grid, and their µm frame. **Inspect** opens a
**cube** of the inspect window inside the widget; its rendering controls are
client-local, and cells are colored from the category panel in the browser.
Only `volume` (config), `volume_label_ids` and `volume_cut` are synced
([ADR 0006](docs/adr/0006-landmarks-hosts-volume-cube.md)), plus whether the cube
is open (`inspect_open`), so Python can open, move and close it (#215).

## Language

**Widget**:
An interactive control embedded in a notebook cell whose state stays in sync with
Python without re-running the cell.
_Avoid_: anywidget, component, view

**Synced state**:
A named value that flows between Python and a widget in either direction when it
changes.
_Avoid_: data blob, payload, props

**Traitlet**:
The name of one synced field on a widget's Python model. Each traitlet has a type
and an optional default.
_Avoid_: property, attribute, key

**Vanilla widget**:
A widget whose browser code is hand-written JavaScript, shipped as source in the
package.
_Avoid_: ESM widget, canvas widget, landmarks widget

**React widget**:
A widget whose browser code is composed with React and shadcn/ui, compiled ahead
of time into a bundle.
_Avoid_: shadcn widget, frontend widget

**Bundle**:
The pre-compiled browser assets for a React widget, shipped inside the installed
package so consumers need no build toolchain.
_Avoid_: static files, .mjs, dist

**Widget consumer**:
A notebook user who installs milume and embeds widgets. No frontend toolchain
required.
_Avoid_: user, end user

**Widget author**:
A contributor who adds or changes widget UI. Works in the frontend source tree
and rebuilds bundles before release.
_Avoid_: developer, maintainer

**Landmark**:
A user-placed geometric annotation on tissue coordinates (point, line, spline,
or shape), with an optional buffer. Lasso, polygon, rectangle, ellipse and the
inspect square are shape landmarks. The widget writes them into the SpatialData
it was given. See `docs/landmarks-spatialdata-contract.md`.
_Avoid_: a second annotation type for drawn regions; storing membership as index lists

**Neighborhood**:
A saved rule `{seeds, mode, k|r}`. Seeds are one or more cell-type labels, or a
landmark. Modes are kNN and radius. Landmark seeds are kNN only, because the
buffer already covers a radius. Membership is recalculated from the rule.
_Avoid_: freezing the current members into a stored index list

**Inspect landmark**:
A square shape landmark saved from Inspect, carrying `size_um` and the z `cut`.
_Avoid_: auto-creating one on every inspect click or window move
