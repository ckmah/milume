"""Headless snapshot renders a PNG through Chrome."""

from __future__ import annotations

import pytest

from milume import LandmarksWidget
from milume.snapshot import get_chrome
from tests.helpers import adata_xy, toy_spatialdata


def test_get_chrome_finds_a_browser():
    path = get_chrome()
    assert path
    assert "chrom" in path.lower() or path.endswith("chrome")


def test_snapshot_returns_png_bytes(tmp_path):
    w = LandmarksWidget(adata_xy([0.0, 1.0, 2.0], [0.0, 1.0, 0.0], color=["a", "b", "a"]), color="label")
    out = tmp_path / "map.png"
    png = w.snapshot(out, width=480, height=320)
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert out.read_bytes() == png
    assert w.state["tab"] == "layers"


def test_snapshot_state_does_not_mutate_widget():
    w = LandmarksWidget(adata_xy([0.0, 1.0], [0.0, 1.0], color=["a", "b"]), color="label")
    before = dict(w.state)
    png = w.snapshot(width=320, height=240, state={"cells": {"point_size": 6.0}}, theme="dark")
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert w.state == before


def test_snapshot_inspect_cube(tmp_path):
    pytest.importorskip("spatialdata")
    sdata = toy_spatialdata(tmp_path / "toy.zarr")
    w = LandmarksWidget(sdata, color="cell_type")
    png = w.snapshot(
        tmp_path / "inspect.png",
        width=640,
        height=480,
        state={"inspect": {"open": True, "preset": "iso"}, "tab": "inspect"},
        theme="dark",
    )
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert (tmp_path / "inspect.png").stat().st_size == len(png)
    assert w.inspect_open is False
