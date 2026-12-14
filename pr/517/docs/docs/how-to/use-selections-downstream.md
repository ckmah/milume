# Use a landmark downstream

Carry a lasso, rectangle, ellipse, or saved Inspect square into pandas, Scanpy, or other Python analysis.

## Goal

Turn the cells inside a shape landmark into an observation subset or a boolean column on `adata.obs`.

## Steps

1. Open milume on AnnData with spatial coordinates (ileum demo):

```python
import milume as ml

adata = ml.ds.ileum_merfish_xu2026()
w = ml.peek(adata, color="cell_type")
w
```

2. Draw a lasso, square, circle, or polygon ([Select regions](../reference/ui/select-regions.md)). Each edit updates `w.landmarks`.

3. Read the latest landmark name and the cell names it covers:

```python
name = w.landmarks[-1]["name"]
hits = w.cells_in(name)  # pd.Index of obs_names
```

4. Join to observations by name (not row index):

```python
adata.obs["in_selection"] = adata.obs_names.isin(hits)
adata_sel = adata[hits].copy()
```

5. Run downstream code on the subset or the flag. Example summary table:

```python
import pandas as pd

summary = pd.DataFrame(
    {"cell_type": adata.obs.loc[hits, "cell_type"].value_counts()}
)
```

Use `w.cells_in("focus")` when the focused landmark or neighborhood in the UI is the one you want ([Methods](../reference/api/landmarks.md#methods)).

`w.selections` and `w.get_obs_names` warn and forward to landmarks and `cells_in` through 3.0.

## Result

`hits` and `adata_sel` (or `adata.obs["in_selection"]`) stay aligned with the map. Re-run steps 3–5 after you edit the landmark.

Traitlets and edge cases are in the [LandmarksWidget API](../reference/api/landmarks.md).
