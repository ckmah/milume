<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ckmah/milume/main/assets/logo/wordmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/ckmah/milume/main/assets/logo/wordmark-light.svg" />
    <img src="https://raw.githubusercontent.com/ckmah/milume/main/assets/logo/wordmark-light.svg" width="280" alt="milume" />
  </picture>
</p>

**Explore spatial biology in your notebook.**

Layer images, cells, and transcripts in 3D, in one reactive widget.

<p align="center">
  <a href="https://ckmah.github.io/milume/assets/milume-montage-web.mp4"><img src="https://raw.githubusercontent.com/ckmah/milume/main/website/landing/assets/montage-poster.png" width="720" alt="milume montage (43 s, click to play): one call opens the widget, draw a spline landmark, measure distances in Python, probe, trace a cell type's nearest neighbors, and inspect cell meshes in 3D" /></a>
</p>

You have a spatial dataset and a hunch. milume turns a notebook cell into a tactile,
reactive surface where you can look at your tissue, select what catches your eye, and
carry that selection straight into code. Cells, landmarks and measurements stay in
plain `AnnData` / `obs_names` / geometry, so what you see on the surface is what you
analyze next.

One call opens it:

```python
import milume

w = milume.peek(adata, color="cell_type")
```

Draw landmarks, save neighborhood rules, color by category or gene, and
read everything back in Python. The name comes from *mille* (thousand, as in
mille-feuille, layers) + *lume* (light).

[![Open in molab](https://marimo.io/molab-shield.svg)](https://molab.marimo.io/github/ckmah/milume/blob/main/demos/landmarks.py)

## Contents

- [Install](#install)
- [Alongside other viewers](#alongside-other-viewers)
- [API](#api)

## Install

```bash
pip install milume
```

With [uv](https://docs.astral.sh/uv/):

```bash
uv add milume
# or, into an existing environment, with .pyc compiled up front for a faster first import:
uv pip install --compile-bytecode milume
```

See the [changelog](https://ckmah.github.io/milume/docs/changelog/) for what changed in each release.

### Use with AI agents

```bash
npx skills add ckmah/milume --skill use-milume
```

In Claude Code, add the marketplace once, then install the plugin (only the `use-milume` skill):

```
/plugin marketplace add ckmah/milume
/plugin install use-milume@milume
```

With milume installed, copy the matching skill from the wheel:

```bash
python -m milume.skill install
```

Skill source: [skills/use-milume/SKILL.md](skills/use-milume/SKILL.md).

Contributors: see [AGENTS.md](AGENTS.md) for dev setup.

### Migrate from spatial-rx

Note: Milume was formerly `spatial-rx`. The API is unchanged; only the names moved:

```bash
pip uninstall spatial-rx
pip install milume
```

```python
import milume   # was: import spatial_rx
```

## Alongside other viewers

Milume complements other viewers. Use `milume` to form intuition: layer images, cells,
and transcripts in a notebook, draw what stands out, and carry those cells straight
into your analysis code. Use heavier viewers when you need to inspect in depth.
Landmarks and neighborhood rules round-trip through SpatialData and `obs_names`, so you can hand
the same regions to any viewer.

## API

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/landmarks_widget_dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="assets/landmarks_widget_light.png" />
  <img alt="Milume LandmarksWidget on Stellaromics colon A2 with clustered cells and drawn landmarks" src="assets/landmarks_widget_light.png" />
</picture>

`milume.peek(data, **kwargs)` opens the surface on your data and returns a widget `w`
you read results from. Full widget guide and generated API reference:
[docs site](https://ckmah.github.io/milume/docs/).

```python
import milume

w = milume.peek(adata, color="cell_type")   # AnnData with obsm["spatial"]
w = milume.peek(sdata, color="cell_type")   # SpatialData on disk: adds the 3D cube
```

Read or set the view from Python, then write a PNG without a notebook frontend:

```python
w.state = {"camera": {"target": [1200.0, 800.0], "zoom": 1.2}, "cells": {"point_size": 3.0}}
w.save_state("view.json")
w.snapshot("view.png", width=1200, height=800)
```

`w.color` still chooses what is coloured. `w.state` holds camera, cells, image, z, tab, and inspect.

| Argument | Meaning |
| --- | --- |
| `data` | `AnnData` with `obsm["spatial"]`, or a `SpatialData` |
| `color` | obs column, gene, gene list, or `obsm` key |
| `genes` | gene(s) to expose for coloring; limits the catalog on large matrices |
| `spatial_key` | `obsm` key holding coordinates (default `"spatial"`) |
| `table`, `image`, `shapes` | override what is inferred from a `SpatialData` |
| `contrast_limits` | display range for the 3D image (default: its 1st percentile to its max, from the coarsest pyramid level) |
| `channels` | SpatialData channel names to show on open. An unknown name raises before the widget renders |

`milume.peek` works on `AnnData` and on-disk `SpatialData` (including Pyxa-backed
mosaics). For **Xenium**, **Atera**, **CosMx**, and other readers, see
[Other platforms](#other-platforms) below and the
[LandmarksWidget guide](https://ckmah.github.io/milume/docs/landmarks/) on the docs site.

### Other platforms

Read with [spatialdata-io](https://github.com/scverse/spatialdata-io) as usual. **Xenium** and **Atera** work with defaults (`obsm["spatial"]` is the cell position in global coordinates). **CosMx** puts FOV-local pixels in `obsm["spatial"]`; use global coordinates instead:

```python
import spatialdata_io as sio
import milume

w = milume.peek(sio.cosmx(path), spatial_key="global")
```

- From a SpatialData, the widget finds the table, the per-slice cell polygons it annotates, a 3D image, and their µm frame (override with `table=`, `image=`, `shapes=`; `contrast_limits=` for the image).
- Press **I** (Inspect): the top toolbar turns into a dashed Inspect pill, hovering shows a live coarse preview of the tissue under the cursor, and a click places a 300 µm window; on release a full-resolution cube of it takes over the plot area, cells drawn as 3D meshes colored like the map, with your landmarks on top. Shift+drag in the cube (or the **Move** tool) slides the window across the tissue; a plain drag orbits. The bottom bar holds the camera (Top, Iso, Side), Move, Reset view, Image, Labels, and Cross-section. There is no Points control. Esc (or ×) closes the cube and leaves Inspect in one press. The side panels' peek tabs stay over the cube, so you can focus a category or Selection to color it.
- **Save window** on the Inspect pill adds the window as a square landmark (`size_um` and `cut`), listed under Landmarks (for example `landmark 1`). Click that row to reopen the window. Read the cells with `w.cells_in("landmark 1")`.
- Hold **Space** to pan in any tool.

Read results back in Python:

| Need | Call |
| --- | --- |
| Cells in a landmark or neighborhood | `w.cells_in(name)` or `w.cells_in("focus")` (a `pd.Index`); `adata.obs[key] = adata.obs_names.isin(w.cells_in(name))` |
| Landmarks as geometry | `landmarks_to_geodataframe(w.landmarks)` |
| Measure against landmarks | `distances`, `composition`, `along_positions` (+ `write_obs`) |
| Compare a subset with the tissue | `enrichment(adata, obs_names, obs_key=...)` |
| XY vs 3D neighbors | `nearest_distances(adata, seeds, obs_key=...)` (needs `obsm["spatial"]` x, y, z) |
| Map colors for other plots | `w.category_colors("cell_type")` |
| Inspect window and cube cut | `w.inspect_open = True` opens the cube at `w.inspect_cx`, `w.inspect_cy`, or at the volume centre when no window is placed (set them to move it; `False` closes it and exits Inspect); `w.inspect_size_um`; `w.volume_cut` = x0, x1, y0, y1, z0, z1 µm (intersect X/Y with the window for the shown box) |

Gene expression loads per gene when you first colour by it, so whole-transcriptome
panels (18k genes × 170k cells) open without sending the matrix. `genes=[...]` restricts
the catalog and preloads it when it packs under 64 MiB.
