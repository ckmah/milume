# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "marimo>=0.25.1",
#     "milume @ file:///workspace",
#     "spatialdata>=0.2",
# ]
# ///

"""Python API e2e target: color, a landmark and the Inspect cube set from Python; a reactive cell reads them back."""

import marimo

__generated_with = "0.25.1"
app = marimo.App(width="full")


@app.cell
def _():
    import tempfile
    from pathlib import Path

    import marimo as mo
    import spatialdata as sd

    from milume import peek

    toy = Path(__file__).resolve().parents[3] / "dev/landmarks-volume/public/dev.sdata.zarr"
    store = Path(tempfile.gettempdir()) / "milume-marimo-e2e-dev.sdata.zarr"
    if not store.exists():
        sd.read_zarr(toy).write(store)
    sdata = sd.read_zarr(store)
    return mo, peek, sdata


@app.cell
def _(mo, peek, sdata):
    w = peek(sdata, color="cell_type")
    # Set from Python before display: must reach the browser model.
    w.color = "cell_id"
    xy = sdata.tables["table"].obsm["spatial"]
    w.landmarks = [{
        "uid": "api-sel",
        "id": "api-sel",
        "name": "api-sel",
        "type": "point",
        "vertices": [[float(xy[0, 0]), float(xy[0, 1])]],
        "buffer_width": 1e-3,
    }]
    # Opens the Inspect cube at the volume centre (#215): the browser loads it over volume_get.
    w.inspect_open = True
    widget = mo.ui.anywidget(w)
    return w, widget


@app.cell
def _(widget):
    widget
    return


@app.cell
def _(mo, w, widget):
    # Reading widget.value makes this cell re-run when the browser changes a trait.
    _ = widget.value
    _n = len(w.cells_in("api-sel"))
    mo.md(f"api-probe n={_n} color={w.color} inspect_open={w.inspect_open}")
    return


if __name__ == "__main__":
    app.run()
