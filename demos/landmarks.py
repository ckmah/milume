# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "huggingface-hub>=0.30",
#     "igraph>=0.11",
#     "leidenalg>=0.10",
#     "marimo>=0.25.1",
#     "marimo-lens",
#     "milume==2.2.0",
#     "scanpy>=1.10",
#     "spatialdata>=0.2",
#     "spatialdata-io @ git+https://github.com/ckmah/spatialdata-io@pyxa-reader",
# ]
# ///

import marimo

__generated_with = "0.25.1"
app = marimo.App(width="medium")


@app.cell(hide_code=True)
def _(mo):
    mo.md(r"""
    > **molab:** Switch from **Preview** to **Run on Server** so this notebook runs properly. The widget needs a live kernel to download data and render; Preview alone will not run this notebook. After the server connects, click **Run all** (the ▶ button at the bottom right) to run the notebook.
    """)
    return


@app.cell
def _():
    import tempfile
    from pathlib import Path

    import marimo as mo
    import scanpy as sc
    import spatialdata as sd

    from milume import peek

    return (
        Path,
        mo,
        peek,
        sc,
        sd,
        tempfile,
    )


@app.cell(hide_code=True)
def _(mo):
    mo.md(r"""
    # Landmarks

    A 100 µm cube of Stellaromics Pyxa output: `small/` of the
    [Stellaromics/demo](https://huggingface.co/datasets/Stellaromics/demo)
    dataset (4,372 cells, 3D DAPI mosaic, ~215 MB download).

    1. Draw landmarks on the canvas. Lasso, polygon, rectangle and ellipse are
       shape landmarks. The widget writes them into this SpatialData.
    2. Wrap the widget in `mo.ui.anywidget` so edits re-run downstream cells.
    3. Enable k-NN or radius on a cell type, or k-NN on a landmark, then
       **Save neighborhood**. The rule is stored and membership is recalculated.
       Read cells with `widget.cells_in(name)`.
    4. **Inspect** (`I`, then click the tissue) opens the DAPI mosaic under the
       window in a 3D cube. Save turns the window into a square landmark.
    """)
    return


@app.cell
def _(Path):
    import importlib.util

    _tier_path = Path(__file__).resolve().parent / "loaders" / "demo_tiers.py"
    _spec = importlib.util.spec_from_file_location("_milume_demo_tiers", _tier_path)
    _tiers = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(_tiers)

    # 3D tier: Stellaromics/demo small/ (counts, metadata µm, DAPI mosaic).
    pyxa_sdata = _tiers.load_3d_small_pyxa()
    return (pyxa_sdata,)


@app.cell
def _(pyxa_sdata, sc):
    # Exploratory clusters to color by
    adata = pyxa_sdata.tables["rna"]
    sc.pp.log1p(adata)
    sc.pp.pca(adata)
    sc.pp.neighbors(adata)
    sc.tl.leiden(adata, key_added="cluster", flavor="leidenalg", n_iterations=2)
    pyxa_sdata.tables["rna"] = adata
    return


@app.cell
def _(Path, pyxa_sdata, sd, tempfile):
    # The inspect cube reads the image from a SpatialData Zarr store on disk.
    store = Path(tempfile.mkdtemp(prefix="milume-")) / "small.sdata.zarr"
    pyxa_sdata.write(store, overwrite=True)
    sdata = sd.read_zarr(store)
    sdata
    return (sdata,)


@app.cell
def _(mo, peek, sdata):
    widget = mo.ui.anywidget(peek(sdata, color="cluster"))
    return (widget,)


@app.cell
def _(widget):
    widget
    return


@app.cell
def _(sdata, widget):
    _ = widget.value
    saved = {
        name: sdata.shapes[name]
        for name in sdata.shapes
        if str(name).startswith("milume_landmarks_")
    }
    saved
    return


if __name__ == "__main__":
    app.run()
