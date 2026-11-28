"""``LandmarksWidget.pseudospace``: browser-written per-cell field."""

import math

import numpy as np
import pandas as pd

from milume.landmarks import _PUBLIC_TRAITS, LandmarksWidget
from tests.helpers import adata_xy


def _widget():
    adata = adata_xy([0.0, 1.0, 2.0], [0.0, 0.0, 0.0])
    return LandmarksWidget(adata), adata


def test_pseudospace_defaults_to_none():
    w, _adata = _widget()
    assert w.pseudospace is None
    assert "pseudospace" in _PUBLIC_TRAITS
    assert "pd.Series(w.pseudospace, index=adata.obs_names)" in _PUBLIC_TRAITS["pseudospace"]
    assert "pd.Series(w.pseudospace, index=adata.obs_names)" in (LandmarksWidget.__doc__ or "")


def test_pseudospace_round_trip_and_outside_cells_are_nan():
    w, adata = _widget()
    w.set_state({"pseudospace": [0.0, None, 1.0]})
    assert len(w.pseudospace) == adata.n_obs
    series = pd.Series(w.pseudospace, index=adata.obs_names)
    assert series.dtype == np.float64
    assert series.iloc[0] == 0.0
    assert bool(series.isna().iloc[1])
    assert series.iloc[2] == 1.0
    assert math.isnan(w.pseudospace[1])

    w.pseudospace = [0.25, 0.5, float("nan")]
    again = pd.Series(w.pseudospace, index=adata.obs_names)
    assert again.tolist()[0] == 0.25
    assert math.isnan(again.iloc[2])


def test_pseudospace_none_when_the_browser_clears_it():
    w, _adata = _widget()
    w.set_state({"pseudospace": [0.0, 0.5, 1.0]})
    w.set_state({"pseudospace": None})
    assert w.pseudospace is None
