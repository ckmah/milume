"""Landmarks and neighborhood rules round-trip through SpatialData."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from milume.annotations import (
    POINTS_ELEMENT,
    SHAPES_ELEMENT,
    apply_annotations,
    cells_mask,
    landmark_mask,
    membership_column,
    neighborhood_mask,
    read_landmarks,
    read_neighborhoods,
)
from milume.selection import selection_mask


def _xy():
    return np.array([[0.0, 0.0], [1.0, 0.0], [0.2, 0.2], [8.0, 8.0]], dtype=float)


def _adata():
    import anndata as ad

    xy = _xy()
    obs = pd.DataFrame(
        {"cell_type": pd.Categorical(["a", "a", "b", "b"])},
        index=[f"c{i}" for i in range(len(xy))],
    )
    adata = ad.AnnData(np.ones((len(xy), 1), dtype=np.float32), obs=obs)
    adata.obsm["spatial"] = xy
    return adata


def _sdata(tmp_path, *, backed: bool):
    import spatialdata as sd

    adata = _adata()
    sdata = sd.SpatialData(tables={"table": adata})
    if not backed:
        return sdata
    dest = tmp_path / "ann.zarr"
    sdata.write(dest)
    return sd.read_zarr(dest)


def _lasso():
    return {
        "uid": "lasso-uid",
        "name": "crypt",
        "type": "shape",
        "vertices": [[-1.0, -1.0], [2.0, -1.0], [2.0, 1.0], [-1.0, 1.0]],
        "buffer_width": 0.0,
        "buffer_side": "both",
    }


def test_lasso_cells_match_the_old_polygon_hit_test():
    xy = _xy()
    old = {
        "id": "crypt",
        "type": "polygon",
        "vertices": _lasso()["vertices"],
    }
    legacy = selection_mask([old], xy[:, 0], xy[:, 1], "crypt")
    mask = landmark_mask(_lasso(), xy[:, 0], xy[:, 1])
    assert list(np.flatnonzero(mask)) == list(np.flatnonzero(legacy))
    assert set(np.array(["c0", "c1", "c2", "c3"])[mask]) == {"c0", "c1", "c2"}


def test_line_buffer_cells_match_the_shapely_band():
    from shapely.geometry import LineString, Point

    from milume.measure import buffer_polygon

    xy = _xy()
    lm = {
        "uid": "line-uid",
        "name": "cut",
        "type": "line",
        "vertices": [[0.0, -1.0], [0.0, 1.0]],
        "buffer_width": 0.5,
        "buffer_side": "both",
    }
    band = buffer_polygon(LineString(lm["vertices"]), "line", buffer_width=0.5, buffer_side="both")
    expected = np.array([band.covers(Point(x, y)) for x, y in xy])
    assert np.array_equal(landmark_mask(lm, xy[:, 0], xy[:, 1]), expected)
    assert landmark_mask(lm, xy[:, 0], xy[:, 1])[0]


def test_knn_and_radius_cell_type_seeds_and_knn_landmark_seeds():
    adata = _adata()
    xy = adata.obsm["spatial"]
    x, y = xy[:, 0], xy[:, 1]
    knn = neighborhood_mask(
        {
            "uid": "n1",
            "name": "near-a",
            "seeds": {"kind": "cell_type", "column": "cell_type", "categories": ["a"]},
            "mode": "knn",
            "k": 1,
            "r": 0,
        },
        [],
        x,
        y,
        adata.obs,
    )
    assert knn[0] and knn[1]
    assert knn[2]
    assert not knn[3]

    radius = neighborhood_mask(
        {
            "uid": "n2",
            "name": "ball-b",
            "seeds": {"kind": "cell_type", "column": "cell_type", "categories": ["b"]},
            "mode": "radius",
            "k": 1,
            "r": 0.15,
        },
        [],
        x,
        y,
        adata.obs,
    )
    assert radius[2] and radius[3]
    assert not radius[0] and not radius[1]

    landmark_rule = neighborhood_mask(
        {
            "uid": "n3",
            "name": "from-crypt",
            "seeds": {"kind": "landmark", "uid": "lasso-uid"},
            "mode": "radius",
            "k": 1,
            "r": 50,
        },
        [_lasso()],
        x,
        y,
        adata.obs,
    )
    assert landmark_rule[0] and not landmark_rule[3]
    saved = {
        "uid": "n3",
        "name": "from-crypt",
        "seeds": {"kind": "landmark", "uid": "lasso-uid"},
        "mode": "radius",
        "k": 1,
        "r": 50,
    }
    from milume.annotations import normalize_neighborhood

    assert normalize_neighborhood(saved)["mode"] == "knn"


def test_round_trip_rename_and_delete_on_zarr(tmp_path):
    from spatialdata.models import ShapesModel, TableModel

    sdata = _sdata(tmp_path, backed=True)
    adata = sdata.tables["table"]
    xy = adata.obsm["spatial"]
    landmarks = [_lasso(), {
        "uid": "pt",
        "name": "mark",
        "type": "point",
        "vertices": [[8.0, 8.0]],
        "buffer_width": 0.5,
        "color": "#00e5ff",
    }]
    rules = [{
        "uid": "n1",
        "name": "near-a",
        "seeds": {"kind": "cell_type", "column": "cell_type", "categories": ["a"]},
        "mode": "knn",
        "k": 1,
        "r": 0,
    }]
    write, delete = apply_annotations(
        sdata, adata, landmarks, rules, coordinate_system="global", x=xy[:, 0], y=xy[:, 1],
    )
    from milume.annotations import flush_zarr

    flush_zarr(sdata, write, delete)
    ShapesModel.validate(sdata.shapes[SHAPES_ELEMENT])
    ShapesModel.validate(sdata.shapes[POINTS_ELEMENT])
    TableModel.validate(sdata.tables["table"])
    assert membership_column("crypt") in adata.obs.columns
    assert bool(adata.obs.loc["c0", membership_column("crypt")])
    assert not bool(adata.obs.loc["c3", membership_column("crypt")])

    import spatialdata as sd

    reopened = sd.read_zarr(sdata.path)
    loaded = read_landmarks(reopened)
    assert [lm["name"] for lm in loaded] == ["crypt", "mark"]
    assert loaded[0]["vertices"][0] == pytest.approx([-1.0, -1.0])
    assert read_neighborhoods(reopened.tables["table"])[0]["mode"] == "knn"
    assert read_neighborhoods(reopened.tables["table"])[0]["k"] == 1

    renamed = [dict(loaded[0], name="crypt-2", id="crypt-2"), loaded[1]]
    write, delete = apply_annotations(
        reopened,
        reopened.tables["table"],
        renamed,
        read_neighborhoods(reopened.tables["table"]),
        coordinate_system="global",
        x=xy[:, 0],
        y=xy[:, 1],
    )
    flush_zarr(reopened, write, delete)
    table = reopened.tables["table"]
    assert membership_column("crypt") not in table.obs.columns
    assert membership_column("crypt-2") in table.obs.columns

    write, delete = apply_annotations(
        reopened, table, [], [], coordinate_system="global", x=xy[:, 0], y=xy[:, 1],
    )
    flush_zarr(reopened, write, delete)
    again = sd.read_zarr(sdata.path)
    assert SHAPES_ELEMENT not in again.shapes
    assert POINTS_ELEMENT not in again.shapes
    assert membership_column("crypt-2") not in again.tables["table"].obs.columns
    assert read_neighborhoods(again.tables["table"]) == []


def test_edit_round_trip_writes_new_geometry_and_membership(tmp_path):
    """A vertex and buffer edit auto-saves, and a reopened store shows both."""
    from milume import LandmarksWidget

    sdata = _sdata(tmp_path, backed=True)
    w = LandmarksWidget(sdata)
    w.landmarks = [{
        "uid": "pt",
        "name": "mark",
        "type": "point",
        "vertices": [[0.0, 0.0]],
        "buffer_width": 0.1,
    }]
    assert list(w.cells_in("mark")) == ["c0"]

    edited = dict(w.landmarks[0])
    edited["vertices"] = [[8.0, 8.0]]
    edited["buffer_width"] = 0.4
    w.landmarks = [edited]
    assert list(w.cells_in("mark")) == ["c3"]

    import spatialdata as sd

    reopened = sd.read_zarr(sdata.path)
    loaded = read_landmarks(reopened)
    assert loaded[0]["uid"] == "pt"
    assert loaded[0]["vertices"][0] == pytest.approx([8.0, 8.0])
    assert loaded[0]["buffer_width"] == pytest.approx(0.4)
    column = membership_column("mark")
    table = reopened.tables["table"]
    assert not bool(table.obs.loc["c0", column])
    assert bool(table.obs.loc["c3", column])
    assert not bool(table.obs.loc["c1", column])


def test_new_widget_reopens_autosaved_landmark(tmp_path):
    """Draw on one widget, then a new widget on the reopened zarr keeps uid and cells."""
    from milume import LandmarksWidget
    import spatialdata as sd

    sdata = _sdata(tmp_path, backed=True)
    w = LandmarksWidget(sdata)
    w.landmarks = [_lasso()]
    uid = w.landmarks[0]["uid"]
    cells = list(w.cells_in("crypt"))
    assert uid == "lasso-uid"
    assert cells == ["c0", "c1", "c2"]

    reopened = sd.read_zarr(sdata.path)
    w2 = LandmarksWidget(reopened)
    assert w2.landmarks[0]["name"] == "crypt"
    assert w2.landmarks[0]["uid"] == uid
    assert list(w2.cells_in("crypt")) == cells


def test_cells_mask_unknown_name_is_none():
    adata = _adata()
    xy = adata.obsm["spatial"]
    assert cells_mask("missing", [_lasso()], [], xy[:, 0], xy[:, 1], adata.obs) is None
