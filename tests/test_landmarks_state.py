"""Public w.state merge, replace, validation, and JSON round-trip."""

from __future__ import annotations

import json

import pytest

from milume import LandmarksWidget, StateError, peek
from tests.helpers import adata_xy, toy_spatialdata


def _widget():
    return LandmarksWidget(adata_xy([0.0, 1.0, 2.0], [0.0, 1.0, 0.0], color=["a", "b", "a"]), color="label")


def test_state_assembles_default_keys():
    w = _widget()
    state = w.state
    assert set(state) == {"camera", "cells", "image", "z", "tab", "inspect"}
    assert state["tab"] == "layers"
    assert state["cells"]["visible"] is True
    assert "color" not in state
    json.dumps(state)


def test_partial_state_merges_and_full_state_replaces():
    w = _widget()
    w.state = {"cells": {"point_size": 3.5}, "tab": "explore"}
    assert w.state["cells"]["point_size"] == 3.5
    assert w.state["cells"]["visible"] is True
    assert w.state["tab"] == "explore"
    assert w.point_size == 3.5

    full = dict(w.state)
    full["tab"] = "info"
    full["cells"] = {**full["cells"], "opacity": 0.4}
    w.state = full
    assert w.state["tab"] == "info"
    assert w.state["cells"]["opacity"] == 0.4
    assert w._cells_opacity == 0.4


def test_state_error_does_not_mutate():
    w = _widget()
    before = dict(w.state)
    with pytest.raises(StateError):
        w.state = {"nope": 1}
    with pytest.raises(StateError):
        w.state = {"cells": {"point_size": 0}}
    with pytest.raises(StateError):
        w.state = {"tab": "nope"}
    with pytest.raises(StateError):
        w.state = {"inspect": {"mode": "nope"}}
    assert w.state == before
    assert w.point_size == before["cells"]["point_size"]


def test_save_and_load_state_round_trip(tmp_path):
    w = _widget()
    w.state = {"camera": {"target": [1.5, 2.5], "zoom": 1.2}, "cells": {"point_size": 4.0}}
    path = w.save_state(tmp_path / "state.json")
    other = _widget()
    loaded = other.load_state(path)
    assert loaded["camera"] == {"target": [1.5, 2.5], "zoom": 1.2}
    assert loaded["cells"]["point_size"] == 4.0
    assert other.state == loaded


def test_peek_accepts_state():
    w = peek(
        adata_xy([0.0, 1.0], [0.0, 1.0], color=["a", "b"]),
        color="label",
        state={"tab": "info", "cells": {"opacity": 0.5}},
    )
    assert isinstance(w, LandmarksWidget)
    assert w.state["tab"] == "info"
    assert w.state["cells"]["opacity"] == 0.5


def test_unknown_channel_raises_before_render(tmp_path):
    pytest.importorskip("spatialdata")
    sdata = toy_spatialdata(tmp_path / "toy.zarr")
    w = LandmarksWidget(sdata, color="cell_type")
    before = dict(w.state)
    with pytest.raises(StateError):
        w.state = {"image": {"channels": [{"name": "not-a-channel", "visible": True}]}}
    assert w.state["image"]["channels"] == before["image"]["channels"]


def test_inspect_mirrors_box_traits(tmp_path):
    pytest.importorskip("spatialdata")
    sdata = toy_spatialdata(tmp_path / "toy.zarr")
    w = LandmarksWidget(sdata, color="cell_type")
    w.state = {"inspect": {"open": True, "cx": 120.0, "cy": 130.0, "size_um": 300.0}}
    assert w.inspect_open is True
    assert w.inspect_cx == 120.0
    assert w.inspect_cy == 130.0
    w.inspect_open = False
    assert w.state["inspect"]["open"] is False
