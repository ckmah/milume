import numpy as np
import pandas as pd
import pytest

from milume import LandmarksWidget
from tests.helpers import adata_xy

SQUARE = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]


def test_widget_frames_the_points_and_colours_categories():
    x = np.array([0.0, 1.0, 2.0, 3.0])
    y = np.array([0.0, 1.0, 0.0, 1.0])
    w = LandmarksWidget(adata_xy(x, y, color=["a", "b", "a", "c"]), color="label")
    assert w.mode == "select"
    assert w._color_state["legend_labels"] == ["a", "b", "c"]
    assert len(w._look["point_palette"]) == 3
    assert w.x_bounds[0] < 0.0 and w.x_bounds[1] > 3.0
    assert w.y_bounds[0] < 0.0 and w.y_bounds[1] > 1.0


def test_point_size_scales_with_point_spacing():
    x = np.array([0.0, 1.0, 2.0, 3.0])
    tight = LandmarksWidget(adata_xy(x, np.zeros(4))).point_size
    loose = LandmarksWidget(adata_xy(x * 10, np.zeros(4))).point_size
    assert tight > 0
    assert loose == pytest.approx(10 * tight)


def test_constructor_rejects_missing_or_empty_adata():
    with pytest.raises(TypeError):
        LandmarksWidget()
    with pytest.raises(TypeError, match="AnnData"):
        LandmarksWidget(object())
    with pytest.raises(ValueError, match="at least one observation"):
        LandmarksWidget(adata_xy([], []))


@pytest.mark.parametrize(
    ("landmark", "expected"),
    [
        ({"type": "shape", "vertices": SQUARE}, ["c0"]),
        (
            {
                "type": "shape",
                "vertices": [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]],
            },
            ["c0"],
        ),
    ],
    ids=["polygon", "square"],
)
def test_cells_in_shape_landmark(landmark, expected):
    adata = adata_xy([0.0, 2.0, 2.0], [0.0, 2.0, 0.0])
    w = LandmarksWidget(adata)
    w.landmarks = [{"uid": "s", "name": "s", "id": "s", **landmark}]
    names = w.cells_in("s")
    assert isinstance(names, pd.Index)
    assert list(names) == expected
    with pytest.raises(KeyError, match="missing"):
        w.cells_in("missing")
    with pytest.raises(KeyError):
        w.cells_in("all")


def test_assigning_selections_warns_and_becomes_a_shape_landmark():
    adata = adata_xy([0.0, 2.0, 2.0], [0.0, 2.0, 0.0])
    w = LandmarksWidget(adata)
    with pytest.warns(DeprecationWarning, match="LandmarksWidget.selections"):
        w.selections = [{"id": "s", "type": "polygon", "vertices": SQUARE}]
    assert w.selections == []
    assert w.landmarks[-1]["type"] == "shape"
    with pytest.warns(DeprecationWarning, match="cells_in"):
        assert list(w.get_obs_names("s")) == ["c0"]


def test_select_type_resets_union_from_python():
    adata = adata_xy(
        [0.0, 1.0, 2.0, 3.0],
        np.zeros(4),
        color=["a", "b", "a", "b"],
    )
    w = LandmarksWidget(adata, color="label")
    w.selected_kind = "type"
    w.selected_type_indices = [0, 1]
    w.select_type(1)
    assert w.selected_type_indices == [1]


def _type_focus_browser_state(
    *,
    selected_index: int,
    selected_type_indices: list[int],
) -> dict:
    return {
        "selected_kind": "type",
        "selected_index": selected_index,
        "selected_type_indices": list(selected_type_indices),
    }


def test_browser_sync_ctrl_click_union_survives_set_state():
    """Replay front-end comm state (set_state) for additive multi-select."""
    adata = adata_xy(
        [0.0, 1.0, 2.0, 3.0],
        np.zeros(4),
        color=["a", "b", "a", "b"],
    )
    w = LandmarksWidget(adata, color="label")
    w.set_state(_type_focus_browser_state(selected_index=0, selected_type_indices=[0]))
    assert w.selected_type_indices == [0]

    sent: list[dict] = []
    orig_send = w._send

    def capture_send(msg, *args, **kwargs):
        sent.append(msg)
        return orig_send(msg, *args, **kwargs)

    w._send = capture_send
    # Worst-case trait apply order: index before indices (would collapse with an observer).
    payload = _type_focus_browser_state(selected_index=1, selected_type_indices=[0, 1])
    w.set_state(dict(sorted(payload.items(), key=lambda kv: kv[0])))

    assert w.selected_type_indices == [0, 1]
    echo_updates = [
        m
        for m in sent
        if isinstance(m, dict) and m.get("method") == "echo_update"
    ]
    assert echo_updates
    echoed = echo_updates[-1]["state"].get("selected_type_indices")
    assert echoed == [0, 1]


def test_browser_sync_remove_one_group_set_state():
    adata = adata_xy(
        [0.0, 1.0, 2.0, 3.0],
        np.zeros(4),
        color=["a", "b", "a", "b"],
    )
    w = LandmarksWidget(adata, color="label")
    w.set_state(_type_focus_browser_state(selected_index=1, selected_type_indices=[0, 1]))
    w.set_state(
        dict(
            sorted(
                _type_focus_browser_state(
                    selected_index=0,
                    selected_type_indices=[1],
                ).items(),
                key=lambda kv: kv[0],
            )
        )
    )
    assert w.selected_type_indices == [1]


def test_focus_region_follows_focused_landmark():
    adata = adata_xy([0.0, 2.0, 2.0], [0.0, 2.0, 0.0])
    w = LandmarksWidget(adata)
    w.landmarks = [
        {"uid": "s0", "name": "s0", "id": "s0", "type": "point", "vertices": [[0.0, 0.0]], "buffer_width": 0.1},
        {"uid": "s1", "name": "s1", "id": "s1", "type": "point", "vertices": [[2.0, 2.0]], "buffer_width": 0.1},
    ]
    w.selected_kind = "landmark"
    w.selected_index = 0
    assert list(w.cells_in("focus")) == ["c0"]
    w.selected_index = 1
    assert list(w.cells_in("focus")) == ["c1"]
    w.selected_kind = ""
    assert w.cells_in("focus").empty


def test_focus_region_is_type_union():
    adata = adata_xy(
        [0.0, 1.0, 2.0, 3.0],
        np.zeros(4),
        color=["a", "b", "a", "b"],
    )
    w = LandmarksWidget(adata, color="label")
    w.selected_kind = "type"
    w.selected_index = 0
    w.selected_type_indices = [0]
    assert list(w.cells_in("focus")) == ["c0", "c2"]
    w.selected_type_indices = [0, 1]
    assert set(w.cells_in("focus")) == {"c0", "c1", "c2", "c3"}


def test_category_colors_match_the_legend():
    x = [0.0, 1.0, 2.0]
    y = [0.0, 1.0, 2.0]
    w = LandmarksWidget(adata_xy(x, y, color=["a", "b", "a"]), color="label")
    colors = w.category_colors()
    assert colors == dict(zip(w._color_state["legend_labels"], w._look["point_palette"]))
    assert colors == w.category_colors("label")
    with pytest.raises(KeyError):
        w.category_colors("missing")


def test_peek_builds_a_landmarks_widget():
    import milume

    w = milume.peek(adata_xy(np.array([0.0, 1.0]), np.array([0.0, 1.0])))
    assert isinstance(w, LandmarksWidget)


def test_hidden_landmark_still_returns_its_cells():
    adata = adata_xy([0.0, 2.0, 2.0], [0.0, 2.0, 0.0])
    w = LandmarksWidget(adata)
    w.landmarks = [{
        "uid": "s",
        "name": "s",
        "id": "s",
        "type": "shape",
        "vertices": [[-1.0, -1.0], [3.0, -1.0], [3.0, 1.0], [-1.0, 1.0]],
        "hidden": True,
    }]
    assert set(w.cells_in("s")) == {"c0", "c2"}
    w.selected_kind = "landmark"
    w.selected_index = 0
    assert set(w.cells_in("focus")) == {"c0", "c2"}
