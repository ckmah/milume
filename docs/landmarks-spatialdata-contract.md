# Landmarks and neighborhoods in SpatialData

One annotation model. The widget keeps the SpatialData it was given and writes
each finished landmark or neighborhood into it, then again on edit, rename and
delete. With no zarr backing, the same elements update in memory only.

Vocabulary: [`CONTEXT.md`](../CONTEXT.md).

## What is stored

| Annotation | SpatialData | Name |
| --- | --- | --- |
| Landmark point | Shapes, circles. `radius` is the buffer width, or `1.0` when there is no buffer | `milume_landmarks_points` |
| Landmark shape, including the inspect square | Shapes, polygons. Columns `uid`, `name`, `type`, `color`, `tension`, `vertices` (JSON), `buffer_width`, `buffer_side`, `order`, plus `size_um` and `cut` for an inspect square | `milume_landmarks_shapes` |
| Landmark line or spline | Polygon around the line at its buffer width. A line with no buffer stores its control vertices in `vertices` and a thin corridor as geometry | `milume_landmarks_lines` |
| Membership | One boolean `obs` column per annotation, `milume_<name>` (characters outside `[0-9A-Za-z_]` become `_`). Recalculated at save. Colors live in `uns["milume"]["colors"]` | the cell table |
| Neighborhood rule | `uns["milume"]["neighborhoods"]`: `{uid, name, seeds, mode, k, r}`. Seeds are `{kind: "cell_type", column, categories}` or `{kind: "landmark", uid}`. Landmark seeds are `mode: "knn"` only | the cell table |
| Pseudospace | Float `obs` column, NaN outside the group | `milume_pseudospace` |

Elements are replaced by those names. There is no version history. 3D region
elements are out of scope.

`uid` is stable. `name` is the display label and changes on rename. The widget
dict also mirrors `name` onto `id` so existing canvas focus keeps working.

## Coordinate system

Coordinates are the tissue space milume plots, inferred from `spatial_key` the
same way as `milume.spatial_units`. The shapes elements use an identity
transform in that coordinate system. Nothing is reprojected.

## Cells

`w.cells_in(name)` returns `obs_names`. A shape with no buffer is the cells
inside it. A buffer is the cells within that width on the chosen side. A
neighborhood is the seeds plus their kNN or radius neighbors, recomputed when
`k`, the seed landmark, or the coordinates change.

`w.selections` and `w.get_obs_names` remain as deprecation shims through 3.0
and warn. Assigning selection geometry becomes a shape landmark.
`landmarks_to_geodataframe` and `geodataframe_to_landmarks` warn and stay
through 3.0. New work reads and writes the elements above.

## Round trip

Draw or assign a landmark or neighborhood, let the widget write a zarr-backed
SpatialData, and open a new widget on that store. The landmarks, neighborhood
rules and membership columns match. Shape elements pass `ShapesModel.validate`.
The table passes `TableModel` checks. Rename, edit and delete update the zarr.
A deleted annotation leaves the shapes element and its `obs` column is dropped.
