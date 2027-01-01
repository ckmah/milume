# LandmarksWidget API

Generated from `milume` sources. For narrative guides, see [Tutorial: explore cells in 2D](../../get-started/tutorial-explore-cells-2d.md).

## `peek()`

```python
def peek(data, **kwargs) -> LandmarksWidget
```

Open a Milume surface on AnnData or SpatialData.

Main notebook entry point for interactive landmarks. Constructs
`LandmarksWidget` with the same keyword arguments.

#### Parameters

- **data, adata** — AnnData with spatial coordinates, or SpatialData (volume inferred). `milume.peek` names this argument `data`; `LandmarksWidget` names the same argument `adata`.
- **spatial_key** — `obsm` key for x/y coordinates (default `"spatial"`).
- **color** — What colours the points: an `obs` column (categorical or numeric), one gene name, a list of gene names, or an `obsm` embedding key. When omitted, the first detected categorical column is used. Assign `w.color = key` later to recolour. An unknown name raises `ColorKeyError`. A gene outside this widget's catalog, or a category column with more than 128 levels, raises `ColorValueError`. The widget stays as it was when either one raises.
- **genes** — Genes offered for view-only colouring. `None` (default) offers every `var_name` and sends each gene's values only when it is first coloured. A name or list restricts the catalog and preloads it when it packs under 64 MiB; larger lists load on demand too, with a warning.
- **table, image, shapes** — SpatialData-only overrides for the inferred table, multiscale image, and the shapes element of per-slice cell polygons (`cell_id` and `Z_um` columns) the Inspect cube meshes. `False` leaves one out.
- **channels** — SpatialData-only channel names to show on open (e.g. `["DAPI"]`). Unknown names raise `ValueError` listing the available names. For 3D images only one channel is allowed in this version.
- **contrast_limits** — SpatialData-only image contrast `(min, max)` for the Inspect cube. Defaults to the coarsest pyramid level's 1st percentile and max.
- **state** — Optional opening `w.state` dict. Partial dicts merge onto the defaults.

#### Notes

The widget keeps a reference to `adata` (no `obs.copy()`, no full-`X`
densify at construct). Chrome follows the notebook cell width; height starts
at 550px and is resizable. `point_size` is the marker radius in the same
units as `obsm` x/y (not a visibility flag). It is seeded at 0.4 times the
median nearest-neighbor distance. `_cells_visible` hides the dots and
restores that same radius. When a micrometre scale is known (`_um_per_unit`,
from a SpatialData coordinate system in micrometres, an AnnData
`uns['spatial']` scale factor, or `uns['spatial_units']`), the Layers
slider edits dot diameter from 1 to 50 µm and the seeded radius is clamped
into that range. With no scale, `point_size` stays in raw coordinate units
and the slider labels them px. Neighbourhood expand runs in the browser from
coordinates; no `obsp` graphs are required.

UI chrome (mode, neighbourhoods, raster controls) stays in the browser and
is not part of the notebook API. Raster bins and probe scores are built
client-side from the loaded gene, embedding, and category packs.

`pseudospace` is one float per cell, in `adata.obs_names` order, or
`None` when grouping is off or the ordered group has fewer than two
landmarks. Cells outside the span are NaN. The browser writes it. Read it,
don't set it.

    pd.Series(w.pseudospace, index=adata.obs_names)

#### Returns

- **LandmarksWidget** — Widget handle `w`. Landmarks and neighborhood rules on a SpatialData are written into that object. Join cells with `cells_in(name)`.

#### Examples

```python
import milume
w = milume.peek(adata, color="cell_type")
w = milume.peek(sdata)  # table, image, cell polygons inferred
```

---

## Constructor parameters

#### Parameters

- **data, adata** — AnnData with spatial coordinates, or SpatialData (volume inferred). `milume.peek` names this argument `data`; `LandmarksWidget` names the same argument `adata`.
- **spatial_key** — `obsm` key for x/y coordinates (default `"spatial"`).
- **color** — What colours the points: an `obs` column (categorical or numeric), one gene name, a list of gene names, or an `obsm` embedding key. When omitted, the first detected categorical column is used. Assign `w.color = key` later to recolour. An unknown name raises `ColorKeyError`. A gene outside this widget's catalog, or a category column with more than 128 levels, raises `ColorValueError`. The widget stays as it was when either one raises.
- **genes** — Genes offered for view-only colouring. `None` (default) offers every `var_name` and sends each gene's values only when it is first coloured. A name or list restricts the catalog and preloads it when it packs under 64 MiB; larger lists load on demand too, with a warning.
- **table, image, shapes** — SpatialData-only overrides for the inferred table, multiscale image, and the shapes element of per-slice cell polygons (`cell_id` and `Z_um` columns) the Inspect cube meshes. `False` leaves one out.
- **channels** — SpatialData-only channel names to show on open (e.g. `["DAPI"]`). Unknown names raise `ValueError` listing the available names. For 3D images only one channel is allowed in this version.
- **contrast_limits** — SpatialData-only image contrast `(min, max)` for the Inspect cube. Defaults to the coarsest pyramid level's 1st percentile and max.
- **state** — Optional opening `w.state` dict. Partial dicts merge onto the defaults.

#### Notes

The widget keeps a reference to `adata` (no `obs.copy()`, no full-`X`
densify at construct). Chrome follows the notebook cell width; height starts
at 550px and is resizable. `point_size` is the marker radius in the same
units as `obsm` x/y (not a visibility flag). It is seeded at 0.4 times the
median nearest-neighbor distance. `_cells_visible` hides the dots and
restores that same radius. When a micrometre scale is known (`_um_per_unit`,
from a SpatialData coordinate system in micrometres, an AnnData
`uns['spatial']` scale factor, or `uns['spatial_units']`), the Layers
slider edits dot diameter from 1 to 50 µm and the seeded radius is clamped
into that range. With no scale, `point_size` stays in raw coordinate units
and the slider labels them px. Neighbourhood expand runs in the browser from
coordinates; no `obsp` graphs are required.

UI chrome (mode, neighbourhoods, raster controls) stays in the browser and
is not part of the notebook API. Raster bins and probe scores are built
client-side from the loaded gene, embedding, and category packs.

`pseudospace` is one float per cell, in `adata.obs_names` order, or
`None` when grouping is off or the ordered group has fewer than two
landmarks. Cells outside the span are NaN. The browser writes it. Read it,
don't set it.

    pd.Series(w.pseudospace, index=adata.obs_names)

## Synced traitlets

Public traitlets from the registry (`milume.landmarks._PUBLIC_TRAITS`). Other synced fields are internal plumbing and may change without notice.

<div class="milume-api-traitlet-table" markdown="1">

| Name | Type | Default | Meaning |
| --- | --- | --- | --- |
| `color` | str | list[str] | `""` | obs column, gene, gene list (blend), or obsm embedding key; assign to recolour (raises ColorKeyError / ColorValueError). |
| `selections` | List[Dict] | `[]` | Deprecated: geometry assignments become shape landmarks; removed in 3.0. |
| `landmarks` | List[Dict] | `[]` | Landmarks (point, line, spline, shape) as dicts with uid, name and vertices. Saved into SpatialData. |
| `pseudospace` | List | `None` | Per-cell position along the ordered pseudospace group, one float per adata.obs_names row (pd.Series(w.pseudospace, index=adata.obs_names)). None when grouping is off or the group has fewer than 2 landmarks. Outside cells are NaN. The browser writes it. Read it, don't set it. |
| `selected_kind` | str | `""` | Kind of the focused item: landmark, neighborhood, type, or empty. |
| `selected_index` | int | `-1` | Index of the focused item within its kind, or -1. |
| `selected_type_indices` | List[Int] | `[]` | Focused category label indices when selected_kind is type. |
| `inspect_cx` | float | `None` | Inspect window centre x in spatial units, or None before placement; set it to move the window and the open cube. |
| `inspect_cy` | float | `None` | Inspect window centre y in spatial units, or None before placement; set it to move the window and the open cube. |
| `inspect_size_um` | float | `300.0` | Inspect window side length in µm. |
| `inspect_open` | bool | `False` | Whether the Inspect cube is open; True opens it at inspect_cx/cy, or at the volume centre when no window is placed; False closes it and exits Inspect. ValueError without a 3D image. |
| `state` | dict | — | JSON view of camera, cells, image, z, tab, and inspect. Partial dicts merge; a dict with every top-level key replaces. color stays on w.color. Bad keys or ranges raise StateError and leave the widget unchanged. |
| `volume` | dict | — | The 3D image behind the Inspect cube (image path, cell polygons path and size, voxel size, origin, contrast); {} without one. Read it, don't set it. |
| `volume_cut` | List[Float] | `[]` | Cube cut box [x0, x1, y0, y1, z0, z1] in µm; the browser writes it on slider release, assign it to cut from Python. |
| `active_category` | str | `""` | Deprecated: derived from color; removed in 3.0. |
| `active_genes` | List[Unicode] | `[]` | Deprecated: derived from color; removed in 3.0. |

</div>

## GeoDataFrame interchange

Convert `w.landmarks` to a durable GeoPandas table (and back). Control vertices live in a JSON `vertices` column; `geometry` is a GIS proxy. The widget does not own SpatialData — assign `sdata['landmarks'] = gdf` in the notebook if needed.

Requires optional `geopandas` and `shapely`.

### `landmarks_to_geodataframe()`

```python
def landmarks_to_geodataframe(landmarks: list[dict] | None)
```

Convert widget landmark dicts to a GeoDataFrame.

#### Parameters

landmarks
    Landmark dicts from `w.landmarks`, or `None` / `[]` for an empty
    frame with contract columns (`id`, `type`, `vertices`, …).

- **.. deprecated:: 2.3** — The widget writes landmarks into SpatialData. This helper remains through 3.0 and warns.

#### Returns

- **geopandas.GeoDataFrame** — Proxy `geometry` plus JSON `vertices` as the round-trip source of truth. Callers assign into SpatialData themselves (e.g. `sdata["landmarks"] = gdf`).

#### Examples

```python
import milume
w = milume.peek(adata)
gdf = milume.landmarks_to_geodataframe(w.landmarks)
len(gdf)
```
0

### `geodataframe_to_landmarks()`

```python
def geodataframe_to_landmarks(gdf)
```

Convert a landmarks GeoDataFrame back to widget dicts.

#### Parameters

- **gdf** — GeoDataFrame produced by `landmarks_to_geodataframe`, or `None` / zero rows.

#### Returns

- **list[dict]** — Widget landmark dicts suitable for `w.landmarks = ...`. Empty input yields `[]`.

#### Examples

```python
import milume
w = milume.peek(adata)
w.landmarks = milume.geodataframe_to_landmarks(
```
...     milume.landmarks_to_geodataframe(w.landmarks)
... )

## Methods

Notebook helpers on the widget handle returned by `milume.peek`.

### `cells_in()`

```python
def cells_in(name: str) -> 'pd.Index'
```

`obs_names` of the cells in a landmark or neighborhood.

`name` is the annotation's display name (or its `uid`), or
`"focus"` for the focused landmark, neighborhood, or category groups.
A hidden landmark still returns its cells. Raises `KeyError` for an
unknown name. Write a column with
`adata.obs[key] = adata.obs_names.isin(w.cells_in(name))`.

### `save_state()`

```python
def save_state(path: str | Any) -> Any
```

Write `w.state` as JSON and return the path.

### `load_state()`

```python
def load_state(path: str | Any) -> dict[str, Any]
```

Read a JSON state file, assign it to `w.state`, and return the live state.

### `snapshot()`

```python
def snapshot(path: str | Any | None = None, *, width: int = 960, height: int = 640, state: dict | None = None, theme: str | None = None) -> bytes
```

Render the widget headlessly and return PNG bytes. Does not keep `state`.

### `category_colors()`

```python
def category_colors(column: str | None = None) -> dict[str, str]
```

Label -> hex colour of a categorical column, as the map draws it.

Defaults to the active category. Use it to colour other views (plots,
the cube) the same way as the points.

### `clear_selections()`

```python
def clear_selections() -> None
```

Deprecated. Selections are gone. This clears the shim trait only.

### `clear_landmarks()`

```python
def clear_landmarks() -> None
```

Remove every landmark from the widget.

### `clear()`

```python
def clear() -> None
```

Remove every landmark and neighborhood.

### `select_type()`

```python
def select_type(index: int) -> None
```

Focus one category group in the active set (replaces a multi-select union).

The browser may set `selected_type_indices` to several groups; this
helper is the notebook path for single-group focus without fighting
front-end sync.

### `get_obs_names()`

```python
def get_obs_names(region: str) -> 'pd.Index'
```

Deprecated. Use `cells_in`.

### `set_points()`

```python
def set_points(x: Any, y: Any) -> None
```

Move the scatter points; colour stays on `color`.

### `set_expression()`

```python
def set_expression(expr: Any) -> None
```

Replace the gene catalog from a table (view-only).

Every column becomes a gene; it preloads under the eager size limit and
loads on demand above it, like `genes=`.

### `set_render_mode()`

```python
def set_render_mode(mode: str) -> None
```

Switch canvas between point scatter and spatial raster bins.

### `set_raster_basis()`

```python
def set_raster_basis(*, genes: str | None = None, embedding: str | None = None, composition: str | None = None) -> None
```

Select bin aggregation basis (genes / embedding / composition).

Bin feature matrices are built in the browser; this only updates traits.

### `clear_raster_query()`

```python
def clear_raster_query() -> None
```

Clear the pinned similarity query bin.
