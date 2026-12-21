from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("spatialdata")

STORE = Path(__file__).resolve().parents[1] / "frontend/dev/landmarks-volume/public/dev.sdata.zarr"
FIXTURE = Path(__file__).resolve().parents[1] / "frontend/dev/landmarks-volume-fixture.json"


def test_unified_dev_fixture_budget_and_components():
    import json

    import spatialdata as sd

    assert STORE.is_dir()
    data_bytes = sum(f.stat().st_size for f in STORE.rglob("*") if f.is_file())
    json_bytes = FIXTURE.stat().st_size
    assert data_bytes + json_bytes <= 5 * 1024 * 1024

    sdata = sd.read_zarr(STORE)
    image = sdata.images["mosaic"]["scale0"]["image"]
    assert tuple(image.dims) == ("c", "z", "y", "x")
    assert list(image.coords["c"].values) == ["DAPI", "PanCK", "CD3"]
    assert image.shape == (3, 64, 750, 750)
    assert "cells" in sdata.labels
    assert "cell_polygons" in sdata.shapes
    assert "transcripts" in sdata.points
    table = sdata.tables["table"]
    assert table.n_obs >= 100
    assert "cell_type" in table.obs
    assert "tissue_region" in table.obs
    assert list(table.var_names) == ["KRT8", "CD3E", "PTPRC"]
    xy = np.asarray(table.obsm["spatial"])
    assert xy[:, 0].max() - xy[:, 0].min() > 500
    assert xy[:, 1].max() - xy[:, 1].min() > 500

    payload = json.loads(FIXTURE.read_text())
    assert payload["volume_cut"] == [0.0, 750.0, 0.0, 750.0, 0.0, 64.0]
    assert payload["inspect_size_um"] == 300.0
    assert payload["volume"]["is_3d"] is True
    assert [c["name"] for c in payload["volume"]["channels"]] == ["DAPI", "PanCK", "CD3"]
    assert payload["_um_per_unit"] == 1.0
    assert payload["_transcripts_visible"] is True
    assert len(payload["_transcripts_xyz"]) > 0


def test_unified_dev_widget_three_channels():
    import spatialdata as sd

    from milume import LandmarksWidget

    sdata = sd.read_zarr(STORE)
    w = LandmarksWidget(sdata, color="cell_type", channels=["DAPI", "PanCK", "CD3"])
    on = [c["name"] for c in w._image_channels if c["visible"]]
    assert on == ["DAPI", "PanCK", "CD3"]
    assert w.volume["is_3d"] is True
    assert len(w.points_data) > 0
    assert w._um_per_unit == 1.0
    assert w._transcripts_visible is True
    assert len(w._transcripts_xyz) > 0
