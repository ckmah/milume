"""LandmarksWidget: draw landmarks on a deck.gl point scatter and save them to SpatialData."""

from __future__ import annotations

import base64
import math
import warnings
from typing import TYPE_CHECKING, Any

import numpy as np
import pandas as pd
import traitlets
from anndata import AnnData
from anywidget import AnyWidget
from anywidget.experimental import command

from milume._assets import widget_css, widget_esm
from .categories import (
    _MAX_LEVELS,
    as_frame,
    default_categorical_palette,
    detect_category_columns,
    encode_category_bundle,
)
from .genes import (
    _normalize_column,
    GENE_FETCH_MAX_NAMES,
    expression_is_log_scaled,
    gene_catalog,
    gene_slices,
)
from .landmarks_color import (
    DEFAULT_COLOR_STATE,
    DEFAULT_LOOK,
    ColorSpec,
    build_color_options,
    color_key_from_value,
    encode_numeric_obs_colors,
    normalize_color_value,
    warn_deprecated_trait,
)
from .annotations import (
    apply_annotations,
    cells_mask,
    coordinate_system_name,
    flush_zarr,
    needs_persist,
    landmark_mask,
    neighborhood_mask,
    normalize_landmark,
    read_landmarks,
    read_neighborhoods,
    selection_to_landmark,
)

if TYPE_CHECKING:
    import numpy as np

_FALLBACK_POINT = "#00e5ff"
# The browser builds the raster (spatial-raster.js) and the neighbor graph
# (spatial-neighbors.js); these are their starting parameters, in world units
# (µm when spatial coords are µm). The window stays 3x the bin edge.
DEFAULT_BIN_SIZE = 8.0
DEFAULT_WINDOW_RADIUS = 24.0
DEFAULT_K_MAX = 64
_SEQUENTIAL_LOW = "#f3e6d4"
_SEQUENTIAL_HIGH = "#ff0099"


def _sequential_palette(
    n: int = 256,
    low: str = _SEQUENTIAL_LOW,
    high: str = _SEQUENTIAL_HIGH,
) -> list[str]:
    """Sample a two-stop sequential colormap to hex colors (low → high).

    Same hex as ``matplotlib.colors.LinearSegmentedColormap.from_list`` with
    ``N=max(n, 2)`` sampled at ``i / (n - 1)`` (``tests/test_palettes.py``):
    linear interpolation per channel, rounded half-to-even to 8 bits.
    """
    import numpy as np

    lo = np.array([int(low[i : i + 2], 16) / 255 for i in (1, 3, 5)])
    hi = np.array([int(high[i : i + 2], 16) / 255 for i in (1, 3, 5)])
    if n <= 1:
        rgb = hi[None, :]
    else:
        t = ((n - 1) * np.linspace(0.0, 1.0, n))[1:-1, None] / (n - 1)
        rgb = np.vstack([lo, t * (hi - lo) + lo, hi])
    return [
        "#" + "".join(format(round(float(c) * 255), "02x") for c in row) for row in rgb
    ]


def _encode_f32(arr: "np.ndarray") -> str:
    import numpy as np

    return base64.b64encode(np.asarray(arr, dtype=np.float32).tobytes()).decode("ascii")


def _pack_transcripts(sdata: Any) -> str:
    import numpy as np

    points = getattr(sdata, "points", None)
    if not points:
        return ""
    if "transcripts" in points:
        frame = points["transcripts"]
    elif len(points) == 1:
        frame = next(iter(points.values()))
    else:
        return ""
    if hasattr(frame, "compute"):
        frame = frame.compute()
    if frame is None or len(frame) == 0:
        return ""
    xyz = np.column_stack(
        [
            np.asarray(frame["x"], dtype=np.float32),
            np.asarray(frame["y"], dtype=np.float32),
            np.asarray(frame["z"], dtype=np.float32) if "z" in frame else np.full(len(frame), np.nan, dtype=np.float32),
        ]
    )
    if "gene" in frame:
        genes = [str(g) for g in frame["gene"].tolist()]
        order = {name: i for i, name in enumerate(dict.fromkeys(genes))}
        codes = np.asarray([order[g] for g in genes], dtype=np.float32)
    else:
        codes = np.zeros(len(frame), dtype=np.float32)
    return _encode_f32(np.column_stack([xyz, codes]))


def _encode_colors(
    color: Any,
    color_map: dict[str, str] | None,
    n: int,
) -> tuple[list[str], "np.ndarray", list[str], float | None, float | None]:
    """Return (palette_hex, valueA, legend_labels, vmin, vmax).

    Categorical: valueA is category index. When ``color_map`` is given, legend
    order follows ``color_map`` key order (then any unmapped labels).
    Continuous: valueA in [0, 1] with a sequential palette (default cream→magenta).
    """
    import numpy as np

    if color is None:
        return [_FALLBACK_POINT], np.zeros(n, dtype=np.float32), [], None, None

    if isinstance(color, str):
        return [color], np.zeros(n, dtype=np.float32), [], None, None

    color_arr = np.asarray(color)
    if color_arr.shape[0] != n:
        raise ValueError(f"color length {color_arr.shape[0]} != n_points {n}")

    if color_arr.dtype.kind in "UOS":
        seen = [str(c) for c in dict.fromkeys(color_arr.tolist())]
        if color_map:
            present = set(seen)
            cats = [str(c) for c in color_map.keys() if str(c) in present]
            cats.extend(c for c in seen if c not in cats)
            fallback = default_categorical_palette(len(cats))
            palette = [
                color_map.get(c, fallback[i]) for i, c in enumerate(cats)
            ]
        else:
            cats = seen
            palette = default_categorical_palette(len(cats))
        cat_to_i = {c: float(i) for i, c in enumerate(cats)}
        idx = np.asarray(
            [cat_to_i[str(c)] for c in color_arr.tolist()], dtype=np.float32
        )
        return palette, idx, cats, None, None

    seq = _sequential_palette(256)
    vals = color_arr.astype(np.float64)
    finite = vals[np.isfinite(vals)]
    if finite.size == 0:
        return seq, np.zeros(n, dtype=np.float32), [], 0.0, 1.0
    pal, norm, vmin, vmax, _ = encode_numeric_obs_colors(vals)
    return pal, norm, [], vmin, vmax


def _numeric_obs_column_names(obs: Any) -> list[str]:
    """Obs column names colourable as sequential ramps (same rule as ``_color_source``)."""
    import pandas as pd

    out: list[str] = []
    for col in obs.columns:
        series = obs[col]
        if pd.api.types.is_numeric_dtype(series) and not pd.api.types.is_bool_dtype(series):
            out.append(str(col))
    return out


def _color_maps_from_uns(adata: Any) -> dict[str, dict[str, str]]:
    """scanpy ``uns['<key>_colors']`` lists aligned to ``obs[key].cat.categories``."""
    maps: dict[str, dict[str, str]] = {}
    uns = getattr(adata, "uns", None) or {}
    obs = getattr(adata, "obs", None)
    if obs is None:
        return maps
    for col in obs.columns:
        colors = uns.get(f"{col}_colors")
        if colors is None:
            continue
        series = obs[col]
        cats = getattr(getattr(series, "cat", None), "categories", None)
        if cats is None:
            continue
        maps[str(col)] = {
            str(cat): str(colors[i])
            for i, cat in enumerate(cats)
            if i < len(colors)
        }
    return maps


_NN_RADIUS_FRAC = 0.4
# Default neighborhood radius cap as a fraction of spatial diagonal.
_DEFAULT_RADIUS_MAX_FRAC = 0.05
_DIAMETER_UM_MIN = 1.0
_DIAMETER_UM_MAX = 50.0


def _median_nn_distance(x_arr: "np.ndarray", y_arr: "np.ndarray") -> float | None:
    """Median nearest-neighbor distance via ``cKDTree`` (construct-time only)."""
    import numpy as np

    n = int(x_arr.shape[0])
    if n < 2:
        return None
    pts = np.column_stack(
        [np.asarray(x_arr, dtype=np.float64), np.asarray(y_arr, dtype=np.float64)]
    )
    try:
        from scipy.spatial import cKDTree

        dist, _ = cKDTree(pts).query(pts, k=2)
        first = np.asarray(dist[:, 1], dtype=np.float64)
        first = first[np.isfinite(first) & (first > 0)]
        if first.size == 0:
            return None
        return float(np.median(first))
    except Exception:
        return None


_SPATIAL_OBSM_SKIP = frozenset(
    {
        "spatial",
        "X_spatial",
        "spatial_compartments",
        "spatial_connectivities",
    }
)
_EMBEDDING_KEY_PREF = (
    "X_pca",
    "X_pca_harmony",
    "X_scVI",
    "X_scvi",
    "X_svd",
    "X_umap",
    "X_tsne",
)


def _discover_embedding_keys(adata: AnnData, *, spatial_key: str = "spatial") -> list[str]:
    """List 2d+ ``obsm`` keys suitable as raster embedding bases."""
    import numpy as np

    skip = set(_SPATIAL_OBSM_SKIP) | {spatial_key}
    keys: list[str] = []
    obsm = getattr(adata, "obsm", None)
    if obsm is None:
        return keys
    for key in obsm.keys():
        name = str(key)
        if name in skip:
            continue
        try:
            mat = np.asarray(obsm[key])
        except Exception:  # noqa: BLE001
            continue
        if mat.ndim == 1:
            mat = mat.reshape(-1, 1)
        if mat.ndim != 2 or mat.shape[0] != adata.n_obs or mat.shape[1] < 1:
            continue
        keys.append(name)
    # Prefer PCA/scVI-like keys first, then the rest alphabetically.
    rank = {k: i for i, k in enumerate(_EMBEDDING_KEY_PREF)}
    keys.sort(key=lambda k: (rank.get(k, len(rank)), k.lower()))
    return keys


def _pick_default_embedding_key(keys: list[str]) -> str:
    if not keys:
        return ""
    for pref in _EMBEDDING_KEY_PREF:
        if pref in keys:
            return pref
    return keys[0]


def _spatial_metrics(
    x_arr: "np.ndarray",
    y_arr: "np.ndarray",
):
    """Padded bounds, marker radius, and default landmark buffer from xy extent.

    Marker radius is ``0.4 * median`` nearest-neighbor distance so disks do not
    cover neighbors at fit zoom. Falls back to ``0.01 * diagonal``.
    """
    xmin, xmax = float(x_arr.min()), float(x_arr.max())
    ymin, ymax = float(y_arr.min()), float(y_arr.max())
    if xmax <= xmin:
        xmax = xmin + 1.0
    if ymax <= ymin:
        ymax = ymin + 1.0
    diag = math.hypot(xmax - xmin, ymax - ymin)
    pad_x = 0.02 * (xmax - xmin)
    pad_y = 0.02 * (ymax - ymin)
    nn = _median_nn_distance(x_arr, y_arr)
    point_size = _NN_RADIUS_FRAC * nn if nn is not None else 0.01 * diag
    return (
        xmin - pad_x,
        xmax + pad_x,
        ymin - pad_y,
        ymax + pad_y,
        float(point_size),
        0.0,
    )


def _default_point_radius(point_size: float, um_per_unit: float | None) -> float:
    if um_per_unit is None or not math.isfinite(um_per_unit) or um_per_unit <= 0:
        return float(point_size)
    diameter = 2.0 * float(point_size) * float(um_per_unit)
    diameter = min(_DIAMETER_UM_MAX, max(_DIAMETER_UM_MIN, diameter))
    return diameter / (2.0 * float(um_per_unit))


_LANDMARKS_API_DOC = """\
Parameters
----------
data, adata
    AnnData with spatial coordinates, or SpatialData (volume inferred).
    `milume.peek` names this argument `data`;
    `LandmarksWidget` names the same argument `adata`.
spatial_key
    ``obsm`` key for x/y coordinates (default ``"spatial"``).
color
    What colours the points: an ``obs`` column (categorical or numeric),
    one gene name, a list of gene names, or an ``obsm`` embedding key.
    When omitted, the first detected categorical column is used.
    Assign ``w.color = key`` later to recolour. An unknown name raises
    ``ColorKeyError``. A gene outside this widget's catalog, or a
    category column with more than 128 levels, raises ``ColorValueError``.
    The widget stays as it was when either one raises.
genes
    Genes offered for view-only colouring. ``None`` (default) offers every
    ``var_name`` and sends each gene's values only when it is first coloured.
    A name or list restricts the catalog and preloads it when it packs under
    64 MiB; larger lists load on demand too, with a warning.
table, image, shapes
    SpatialData-only overrides for the inferred table, multiscale image, and
    the shapes element of per-slice cell polygons (``cell_id`` and ``Z_um``
    columns) the Inspect cube meshes. ``False`` leaves one out.
channels
    SpatialData-only channel names to show on open (e.g. ``["DAPI"]``). Unknown
    names raise ``ValueError`` listing the available names. For 3D images only
    one channel is allowed in this version.
contrast_limits
    SpatialData-only image contrast ``(min, max)`` for the Inspect cube.
    Defaults to the coarsest pyramid level's 1st percentile and max.
state
    Optional opening ``w.state`` dict. Partial dicts merge onto the defaults.

Notes
-----
The widget keeps a reference to ``adata`` (no ``obs.copy()``, no full-``X``
densify at construct). Chrome follows the notebook cell width; height starts
at 550px and is resizable. ``point_size`` is the marker radius in the same
units as ``obsm`` x/y (not a visibility flag). It is seeded at 0.4 times the
median nearest-neighbor distance. ``_cells_visible`` hides the dots and
restores that same radius. When a micrometre scale is known (``_um_per_unit``,
from a SpatialData coordinate system in micrometres, an AnnData
``uns['spatial']`` scale factor, or ``uns['spatial_units']``), the Layers
slider edits dot diameter from 1 to 50 µm and the seeded radius is clamped
into that range. With no scale, ``point_size`` stays in raw coordinate units
and the slider labels them px. Neighbourhood expand runs in the browser from
coordinates; no ``obsp`` graphs are required.

UI chrome (mode, neighbourhoods, raster controls) stays in the browser and
is not part of the notebook API. Raster bins and probe scores are built
client-side from the loaded gene, embedding, and category packs.

``pseudospace`` is one float per cell, in ``adata.obs_names`` order, or
``None`` when grouping is off or the ordered group has fewer than two
landmarks. Cells outside the span are NaN. The browser writes it. Read it,
don't set it.

    pd.Series(w.pseudospace, index=adata.obs_names)
"""


def _validate_channels(channels: list[str], src: Any) -> None:
    available = list(src.channel_names)
    unknown = [name for name in channels if name not in available]
    if unknown:
        raise ValueError(
            f"unknown channel(s) {unknown!r}; available: {', '.join(available) or '(none)'}"
        )


def _initial_image_channels(src: Any, channels: list[str] | None) -> list[dict[str, Any]]:
    names = list(src.channel_names)
    limits = list(src.channel_contrast_limits)
    constant_zero = set(src.constant_zero_channels)
    visible_names: set[str]
    if channels is None:
        visible_names = set()
        for i, name in enumerate(names):
            if i in constant_zero:
                continue
            visible_names.add(name)
            break
    else:
        visible_names = set(channels)
    out: list[dict[str, Any]] = []
    for i, name in enumerate(names):
        lo, hi = limits[i] if i < len(limits) else (0.0, 1.0)
        out.append(
            {
                "name": name,
                "visible": name in visible_names and i not in constant_zero,
                "contrast_limits": (lo, hi),
                "constant_zero": i in constant_zero,
                "alpha": 0.55,
            }
        )
    return out


class _PseudospaceFloat(traitlets.Float):
    def validate(self, obj, value):
        if value is None:
            return float("nan")
        return super().validate(obj, value)


class ColorKeyError(traitlets.TraitError, KeyError):
    """``color`` names neither an ``obs`` column, a gene, nor an embedding key; exported as ``milume.ColorKeyError``."""


class ColorValueError(traitlets.TraitError, ValueError):
    """``color`` names a column or gene that cannot be shown; exported as ``milume.ColorValueError``."""


class StateError(traitlets.TraitError, ValueError):
    """``state`` has an unknown key, a bad range, or an unknown channel; exported as ``milume.StateError``."""


class LandmarksWidget(AnyWidget):
    """Draw landmarks on AnnData or SpatialData coordinates.

    Interactive anywidget for spatial maps. Pass AnnData with
    ``obsm[spatial_key]`` or SpatialData (table and Inspect cube inferred).
    When the argument is a SpatialData, finished landmarks and neighborhood
    rules are written into it. Notebook entry point: `milume.peek`.
    """

    _esm = widget_esm("landmarks")
    _css = widget_css()

    # --- Public notebook API (see ``_PUBLIC_TRAITS``) ---
    color = ColorSpec(default_value="").tag(sync=True)  # obs column, gene, gene list, or obsm key
    # Deprecated: assigning geometry becomes shape landmarks. Removed in 3.0.
    selections = traitlets.List(traitlets.Dict(), default_value=[]).tag(sync=True)
    landmarks = traitlets.List(traitlets.Dict(), default_value=[]).tag(sync=True)
    neighborhoods = traitlets.List(traitlets.Dict(), default_value=[]).tag(sync=True)
    pseudospace = traitlets.List(
        _PseudospaceFloat(), allow_none=True, default_value=None
    ).tag(sync=True)
    selected_kind = traitlets.Unicode("").tag(sync=True)
    selected_index = traitlets.Int(-1).tag(sync=True)
    # Indices into ``legend_labels`` for the active category when ``selected_kind`` is ``type``.
    selected_type_indices = traitlets.List(traitlets.Int(), default_value=[]).tag(
        sync=True
    )
    # Inspect window centre (µm; None until a press or Python places it) and side (a
    # fixed 300 µm, written by the browser at placement; Python reads it). Setting the
    # centre moves the window, and the open cube with it.
    inspect_cx = traitlets.Float(allow_none=True, default_value=None).tag(sync=True)
    inspect_cy = traitlets.Float(allow_none=True, default_value=None).tag(sync=True)
    inspect_size_um = traitlets.Float(300.0).tag(sync=True)
    # Whether the Inspect cube is open. True opens it at inspect_cx/cy (the volume
    # centre when no window is placed); False closes it and exits Inspect, like Exit.
    # The browser writes False when the user closes the cube or leaves Inspect.
    inspect_open = traitlets.Bool(False).tag(sync=True)
    # JSON view of camera, cells, image, z, tab, and inspect. Partial dicts merge; a full dict replaces.
    state = traitlets.Dict(default_value={}).tag(sync=True)
    active_category = traitlets.Unicode("").tag(sync=True)  # Deprecated: derived from color; removed in 3.0.
    # View-only gene selection (chrome ↔ engine); not a notebook analysis API.
    active_genes = traitlets.List(traitlets.Unicode(), default_value=[]).tag(sync=True)  # Deprecated: derived from color; removed in 3.0.

    # --- Internal plumbing (synced, not notebook API) ---
    mode = traitlets.Unicode("select").tag(sync=True)
    x_bounds = traitlets.Tuple(
        traitlets.Float(), traitlets.Float(), default_value=(0.0, 1.0)
    ).tag(sync=True)
    y_bounds = traitlets.Tuple(
        traitlets.Float(), traitlets.Float(), default_value=(0.0, 1.0)
    ).tag(sync=True)
    points_data = traitlets.Unicode("").tag(sync=True)  # base64 float32 Nx4
    point_size = traitlets.Float(2.0).tag(sync=True)
    _cells_visible = traitlets.Bool(True).tag(sync=True)
    _cells_opacity = traitlets.Float(0.8).tag(sync=True)
    _um_per_unit = traitlets.Float(allow_none=True, default_value=None).tag(sync=True)
    default_buffer_width = traitlets.Float(0.0).tag(sync=True)
    type_neighborhoods = traitlets.List(traitlets.Dict(), default_value=[]).tag(sync=True)
    _color_options = traitlets.Dict(default_value={}).tag(sync=True)
    _color_state = traitlets.Dict(default_value=dict(DEFAULT_COLOR_STATE)).tag(sync=True)
    _look = traitlets.Dict(default_value=dict(DEFAULT_LOOK)).tag(sync=True)
    _category_columns = traitlets.List(traitlets.Dict(), default_value=[]).tag(sync=True)
    _category_codes = traitlets.Unicode("").tag(sync=True)  # base64 int32, col-major
    # Preloaded ``genes=`` pack (empty = load on demand).
    _gene_csc_indptr = traitlets.Unicode("").tag(sync=True)
    _gene_csc_indices = traitlets.Unicode("").tag(sync=True)
    _gene_csc_data = traitlets.Unicode("").tag(sync=True)
    _gene_csc_codec = traitlets.Unicode("").tag(sync=True)
    # True when input expression is already log-scaled (disables log1p toggle).
    gene_expression_logged = traitlets.Bool(False).tag(sync=True)
    # Packed RGB embedding channels for point coloring (col-major float32 [0, 1]).
    _embedding_values = traitlets.Unicode("").tag(sync=True)
    _embedding_channel_labels = traitlets.List(traitlets.Unicode(), default_value=[]).tag(
        sync=True
    )
    # Full raw embedding for client raster (row-major float32 ``n × d``).
    _embedding_matrix = traitlets.Unicode("").tag(sync=True)
    _embedding_matrix_dim = traitlets.Int(0).tag(sync=True)

    # Slider caps for client-side neighborhood queries (no CSR sync).
    neighbor_radius_max = traitlets.Float(0.0).tag(sync=True)
    neighbor_k_max = traitlets.Int(DEFAULT_K_MAX).tag(sync=True)
    # Chrome bumps this; engine promotes neighborhood → selection client-side.
    promote_tick = traitlets.Int(0).tag(sync=True)
    promote_buffer_tick = traitlets.Int(0).tag(sync=True)
    show_rulers = traitlets.Bool(False).tag(sync=True)

    # --- Raster bins + similarity query ---
    render_mode = traitlets.Unicode("points").tag(sync=True)  # points | raster
    raster_bin_size = traitlets.Float(0.0).tag(sync=True)
    # Aggregation window radius in world units (µm when spatial is µm).
    raster_window_radius = traitlets.Float(0.0).tag(sync=True)
    raster_origin_x = traitlets.Float(0.0).tag(sync=True)
    raster_origin_y = traitlets.Float(0.0).tag(sync=True)
    raster_n_cols = traitlets.Int(0).tag(sync=True)
    raster_n_rows = traitlets.Int(0).tag(sync=True)
    raster_n_bins = traitlets.Int(0).tag(sync=True)
    raster_bin_rows = traitlets.Unicode("").tag(sync=True)  # base64 int32
    raster_bin_cols = traitlets.Unicode("").tag(sync=True)
    raster_bin_counts = traitlets.Unicode("").tag(sync=True)
    raster_features = traitlets.Unicode("").tag(sync=True)  # base64 float32 row-major
    raster_feature_dim = traitlets.Int(0).tag(sync=True)
    raster_feature_labels = traitlets.List(traitlets.Unicode(), default_value=[]).tag(
        sync=True
    )
    raster_query_bin = traitlets.Int(-1).tag(sync=True)  # -1 = none (pin)
    raster_similarity_enabled = traitlets.Bool(False).tag(sync=True)
    raster_threshold = traitlets.Float(0.0).tag(sync=True)
    raster_status = traitlets.Unicode("").tag(sync=True)

    # 3D cube (LandmarksWidget(sdata)): Python-set config, the table row of each
    # polygon cell, and the cut box the widget writes on slider release. Rendering
    # controls are client-local (ADR 0005 / 0006).
    volume = traitlets.Dict(default_value={}).tag(sync=True)
    volume_cell_rows = traitlets.Unicode("").tag(sync=True)  # base64 int32, polygon cell order
    volume_cut = traitlets.List(traitlets.Float(), default_value=[]).tag(sync=True)
    z_focus_um = traitlets.Float(0.0).tag(sync=True)
    z_band_lo_um = traitlets.Float(0.0).tag(sync=True)
    z_band_hi_um = traitlets.Float(0.0).tag(sync=True)
    _image_channels = traitlets.List(traitlets.Dict(), default_value=[]).tag(sync=True)
    _image_visible = traitlets.Bool(True).tag(sync=True)
    _image_alpha = traitlets.Float(0.55).tag(sync=True)
    _image_mip = traitlets.Bool(False).tag(sync=True)  # volume: maximum intensity instead of accumulated
    _transcripts_xyz = traitlets.Unicode("").tag(sync=True)
    _transcripts_visible = traitlets.Bool(True).tag(sync=True)
    # Headless / notebook view of fields the chrome used to keep only in the browser.
    _map_camera = traitlets.Dict(allow_none=True, default_value=None).tag(sync=True)
    _shell_tab = traitlets.Unicode("layers").tag(sync=True)
    _inspect_preset = traitlets.Unicode(allow_none=True, default_value="top").tag(sync=True)
    _inspect_camera = traitlets.Dict(allow_none=True, default_value=None).tag(sync=True)
    _inspect_mode = traitlets.Unicode("additive").tag(sync=True)
    _inspect_gamma = traitlets.Float(1.0).tag(sync=True)

    _color_derived_sync = False
    _state_syncing = False
    _state_ready = False

    def _map_gene_payload(self, payload: dict[str, str]) -> dict[str, str]:
        out: dict[str, str] = {}
        for key, value in payload.items():
            if key.startswith("gene_csc_"):
                out[f"_{key}"] = value
            else:
                out[key] = value
        return out

    def _state(self) -> dict[str, Any]:
        return dict(self._color_state or DEFAULT_COLOR_STATE)

    def _look_state(self) -> dict[str, Any]:
        return dict(self._look or DEFAULT_LOOK)

    def _patch_color_state(self, **patch: Any) -> None:
        self._color_state = {**self._state(), **patch}

    def _patch_look(self, **patch: Any) -> None:
        self._look = {**self._look_state(), **patch}

    def _refresh_color_options(self) -> None:
        adata = getattr(self, "_adata", None)
        if adata is None:
            self._color_options = {"obs": {}, "genes": [], "embeddings": {}}
            return
        emb_keys = _discover_embedding_keys(adata)
        stored = getattr(self, "_gene_meta", None) or {}
        gene_meta = list(stored.values()) if isinstance(stored, dict) else list(stored)
        self._color_options = build_color_options(
            category_columns=list(self._category_columns or []),
            gene_names=list(gene_meta),
            embedding_keys=list(emb_keys),
            adata=adata,
        )

    def _sync_derived_color_views(self) -> None:
        """Keep deprecated ``active_*`` traits aligned with ``color`` without warnings."""
        value = normalize_color_value(self.color)
        if isinstance(value, list):
            cat, genes = "", list(value)
        elif not value:
            cat, genes = "", []
        else:
            source = self._color_source(str(value))
            if source == "gene":
                cat, genes = "", [str(value)]
            elif source == "embedding":
                cat, genes = "", []
            elif source == "category":
                cat, genes = str(value), []
            else:
                cat, genes = "", []
        self._color_derived_sync = True
        try:
            self.active_category = cat
            self.active_genes = genes
        finally:
            self._color_derived_sync = False

    def __init__(
        self,
        adata: AnnData | Any,
        *,
        spatial_key: str = "spatial",
        color: str | list[str] | None = None,
        genes: str | list[str] | None = None,
        table: str | None = None,
        image: str | bool | None = None,
        shapes: str | bool | None = None,
        channels: list[str] | None = None,
        contrast_limits: tuple[float, float] | None = None,
        state: dict | None = None,
    ) -> None:
        """Build from AnnData or SpatialData.

        See `milume.peek` and the class docstring for parameters and
        notebook traitlets.

        Examples
        --------
        >>> w = LandmarksWidget(adata, color="cell_type")
        >>> w = LandmarksWidget(sdata)  # table, image, cell polygons, frame inferred
        """
        import numpy as np

        volume_source = None
        source_sdata = None
        if not isinstance(adata, AnnData) and hasattr(adata, "tables"):
            from .volume_source import image_contrast_limits, resolve_volume

            source_sdata = adata
            sdata = adata
            adata, volume_source = resolve_volume(sdata, table=table, image=image, shapes=shapes)
            if volume_source is not None:
                if channels is not None:
                    _validate_channels(channels, volume_source)
                if contrast_limits is None:
                    contrast_limits = image_contrast_limits(sdata.images[volume_source.image])
        if not isinstance(adata, AnnData):
            raise TypeError("LandmarksWidget(data) requires an AnnData or a SpatialData")

        if spatial_key not in adata.obsm:
            raise ValueError(
                f"adata.obsm[{spatial_key!r}] is required: pass spatial_key=<an obsm key> or add "
                "positions to the table first"
            )
        xy = np.asarray(adata.obsm[spatial_key], dtype=np.float64)
        if xy.ndim != 2 or xy.shape[1] < 2:
            raise ValueError(f"adata.obsm[{spatial_key!r}] must be (n, ≥2)")
        if xy.shape[0] != adata.n_obs:
            raise ValueError("spatial coords length must match adata.n_obs")
        n = int(xy.shape[0])
        if n == 0:
            raise ValueError("adata must contain at least one observation")

        x_arr = np.asarray(xy[:, 0], dtype=np.float64)
        y_arr = np.asarray(xy[:, 1], dtype=np.float64)
        z_arr = (
            np.asarray(xy[:, 2], dtype=np.float64)
            if xy.shape[1] >= 3
            else np.full(n, np.nan, dtype=np.float64)
        )
        xmin, xmax, ymin, ymax, point_size, buffer_width = _spatial_metrics(
            x_arr, y_arr
        )
        from .spatial_units import default_raster_scales, infer_obsm_spatial_units, infer_um_per_unit

        spatial_units = infer_obsm_spatial_units(
            adata, spatial_key=spatial_key, sdata=source_sdata
        )
        um_per_unit = infer_um_per_unit(
            adata, spatial_key=spatial_key, sdata=source_sdata
        )
        point_size = _default_point_radius(point_size, um_per_unit)
        raster_bin_size, raster_window_radius = default_raster_scales(
            x_arr, y_arr, units=spatial_units
        )
        diag = math.hypot(xmax - xmin, ymax - ymin)
        radius_max = float(_DEFAULT_RADIUS_MAX_FRAC * diag)
        nx = (2.0 * (x_arr - xmin) / (xmax - xmin) - 1.0).astype(np.float32)
        ny = (2.0 * (y_arr - ymin) / (ymax - ymin) - 1.0).astype(np.float32)

        maps = _color_maps_from_uns(adata)
        # Reference obs — do not obs.copy() / attach synthetic x,y columns.
        df = as_frame(adata.obs)
        cat_names = detect_category_columns(df)
        if color and color in cat_names:
            cat_names = [str(color), *[c for c in cat_names if c != color]]
        cat_meta, cat_codes, cat_labels = encode_category_bundle(
            df, cat_names, color_maps=maps
        )

        palette, value_a, labels, vmin, vmax = _encode_colors(None, None, n)
        legend = ""
        active_cat = ""
        if cat_meta:
            active_cat = cat_meta[0]["name"]
            palette = list(cat_meta[0]["palette"])
            labels = list(cat_meta[0]["labels"])
            legend = active_cat
        points = np.column_stack([nx, ny, value_a, z_arr.astype(np.float32)])

        self._adata = adata
        self._sdata = source_sdata
        self._spatial_key = spatial_key
        self._coordinate_system = (
            coordinate_system_name(source_sdata, adata, spatial_key) if source_sdata is not None else "global"
        )
        self._persisting = False
        self._selection_shim = False
        loaded_landmarks = read_landmarks(source_sdata) if source_sdata is not None else []
        loaded_neighborhoods = read_neighborhoods(adata) if source_sdata is not None else []
        self._expr_frame = None
        self._x_scale = "linear"
        self._y_scale = "linear"
        self._data_x = x_arr
        self._data_y = y_arr
        self._obs_names = adata.obs_names
        self._data_label_arrays = cat_labels
        self._data_labels = cat_labels.get(active_cat)

        gene_meta, gene_payload = gene_catalog(adata, genes, n)
        self._set_gene_source(adata, gene_meta)
        gene_logged = bool(expression_is_log_scaled(adata)) if gene_meta else False
        embedding_keys = _discover_embedding_keys(adata, spatial_key=spatial_key)
        embedding_key = _pick_default_embedding_key(embedding_keys)
        color_options = build_color_options(
            category_columns=cat_meta,
            gene_names=gene_meta,
            embedding_keys=embedding_keys,
            adata=adata,
        )
        color_state = dict(DEFAULT_COLOR_STATE)
        color_state["legend_labels"] = list(labels)
        color_state["legend_title"] = legend
        color_state["raster_embedding_key"] = embedding_key
        look = dict(DEFAULT_LOOK)
        look["point_palette"] = list(palette)
        look["color_vmin"] = float(vmin if vmin is not None else 0.0)
        look["color_vmax"] = float(vmax if vmax is not None else 1.0)

        self._color_derived_sync = True
        try:
            AnyWidget.__init__(
                self,
                mode="select",
                x_bounds=(xmin, xmax),
                y_bounds=(ymin, ymax),
                points_data=_encode_f32(points),
                point_size=float(point_size),
                _cells_visible=True,
                _cells_opacity=0.8,
                _um_per_unit=um_per_unit,
                default_buffer_width=float(buffer_width),
                _color_options=color_options,
                _color_state=color_state,
                _look=look,
                _category_columns=cat_meta,
                _category_codes=cat_codes,
                active_category=active_cat,
                **self._map_gene_payload(gene_payload),
                active_genes=[],
                gene_expression_logged=gene_logged,
                _embedding_values="",
                _embedding_channel_labels=[],
                _embedding_matrix="",
                _embedding_matrix_dim=0,
                render_mode="points",
                raster_bin_size=float(raster_bin_size),
                raster_window_radius=float(raster_window_radius),
                raster_status="",
                neighbor_k_max=int(DEFAULT_K_MAX),
                neighbor_radius_max=radius_max,
                landmarks=loaded_landmarks,
                neighborhoods=loaded_neighborhoods,
            )
        finally:
            self._color_derived_sync = False
        if color:
            self.color = color if isinstance(color, list) else str(color)
        self._pack_embedding_values()
        self._pack_embedding_matrix()

        self._volume_store_root = None
        self._volume_allow_prefixes: tuple[str, ...] = ()
        self._volume_centre_xy: tuple[float, float] | None = None
        if volume_source is not None:
            self._attach_volume(volume_source, contrast_limits, channels=channels)
        if source_sdata is not None:
            self._transcripts_xyz = _pack_transcripts(source_sdata)
        self._init_z_band_defaults(z_arr)
        self._refresh_color_options()
        self.observe(self._on_annotations_changed, names=["landmarks", "neighborhoods", "pseudospace"])
        self.observe(self._on_selections, names=["selections"])
        from .landmarks_state import STATE_SOURCE_TRAITS

        self._state_syncing = True
        try:
            self.state = self._assemble_public_state()
        finally:
            self._state_syncing = False
        self._state_ready = True
        self.observe(self._refresh_public_state, names=list(STATE_SOURCE_TRAITS))
        if state is not None:
            self.state = state
        if self._sdata is not None:
            self._persist_annotations()

    def _attach_volume(
        self,
        src: Any,
        contrast_limits: tuple[float, float],
        *,
        channels: list[str] | None = None,
    ) -> None:
        from .volume_comm import normalize_allow_prefixes

        # Only the cube's image and cell polygons: tables and expression are never served.
        allow = (f"images/{src.image}/",) + ((f"shapes/{src.shapes}/",) if src.shapes else ())
        self._volume_store_root = src.root
        self._volume_allow_prefixes = normalize_allow_prefixes(allow)
        (sz, sy, sx), (oz, oy, ox), (d, h, w) = src.voxel_size_um, src.origin_um, src.shape_zyx
        channel_state = _initial_image_channels(src, channels)
        self._image_channels = channel_state
        volume = {
            "image_url": f"images/{src.image}/",
            "voxel_size_um": [sz, sy, sx],
            "origin_um": [oz, oy, ox],
            "contrast_limits": [float(v) for v in contrast_limits],
            "dims": list(src.dims),
            "is_3d": bool(src.is_3d),
            "coordinate_system": src.coordinate_system,
            "image_transform": dict(src.image_transform),
            "channels": [
                {
                    "name": entry["name"],
                    "visible": bool(entry["visible"]),
                    "contrast_limits": [float(entry["contrast_limits"][0]), float(entry["contrast_limits"][1])],
                    "constant_zero": bool(entry["constant_zero"]),
                }
                for entry in channel_state
            ],
        }
        if src.shapes:
            path = src.shapes_path
            volume["cells"] = {"url": path, "bytes": (src.root / path).stat().st_size}
            self.volume_cell_rows = base64.b64encode(src.cell_rows.tobytes()).decode("ascii")
        self.volume = volume
        self.volume_cut = [ox, ox + w * sx, oy, oy + h * sy, oz, oz + d * sz]
        self._volume_centre_xy = (ox + w * sx / 2.0, oy + h * sy / 2.0)
        self._image_visible = True
        self._image_alpha = 0.55

    def _init_z_band_defaults(self, z_arr: Any) -> None:
        import numpy as np

        z = np.asarray(z_arr, dtype=np.float64)
        finite = z[np.isfinite(z)]
        if finite.size == 0:
            return
        z_min, z_max = float(finite.min()), float(finite.max())
        focus = float(np.median(finite))
        half = 5.0
        lo = max(z_min, focus - half)
        hi = min(z_max, focus + half)
        if hi - lo < 5.0:
            mid = 0.5 * (lo + hi)
            lo = max(z_min, mid - 2.5)
            hi = min(z_max, mid + 2.5)
        self.z_focus_um = focus
        self.z_band_lo_um = lo
        self.z_band_hi_um = hi

    @traitlets.validate("inspect_open")
    def _validate_inspect_open(self, proposal: dict[str, Any]) -> bool:
        """Opening needs a 3D image; with no window placed yet it opens at the volume centre."""
        value = bool(proposal["value"])
        if not value:
            return False
        if not (self.volume or {}).get("image_url") or not (self.volume or {}).get("is_3d"):
            raise ValueError(
                "inspect_open needs a 3D image: build the widget from SpatialData with a 3D image"
            )
        centre = getattr(self, "_volume_centre_xy", None)
        if (self.inspect_cx is None or self.inspect_cy is None) and centre:
            # Sent before inspect_open, so the browser opens the cube at this window.
            with self.hold_sync():
                self.inspect_cx, self.inspect_cy = centre
        return True

    def _assemble_public_state(self) -> dict[str, Any]:
        from .landmarks_state import assemble_state

        return assemble_state(self)

    def _refresh_public_state(self, _change: object = None) -> None:
        if self._state_syncing:
            return
        assembled = self._assemble_public_state()
        if assembled == self.state:
            return
        self._state_syncing = True
        try:
            self.state = assembled
        finally:
            self._state_syncing = False

    @traitlets.validate("state")
    def _validate_state(self, proposal: dict[str, Any]) -> dict[str, Any]:
        if self._state_syncing or not self._state_ready:
            value = proposal["value"]
            return dict(value) if isinstance(value, dict) else {}
        from .landmarks_state import prepare_state

        return prepare_state(self, proposal["value"])

    @traitlets.observe("state")
    def _on_public_state(self, change: dict[str, Any]) -> None:
        if self._state_syncing or not self._state_ready:
            return
        from .landmarks_state import apply_state

        self._state_syncing = True
        try:
            apply_state(self, change["new"])
            assembled = self._assemble_public_state()
            if assembled != self.state:
                self.state = assembled
        finally:
            self._state_syncing = False

    def save_state(self, path: str | Any) -> Any:
        """Write ``w.state`` as JSON and return the path."""
        import json
        from pathlib import Path

        out = Path(path)
        out.write_text(json.dumps(self.state, indent=2) + "\n", encoding="utf-8")
        return out

    def load_state(self, path: str | Any) -> dict[str, Any]:
        """Read a JSON state file, assign it to ``w.state``, and return the live state."""
        import json
        from pathlib import Path

        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        self.state = payload
        return dict(self.state)

    def snapshot(
        self,
        path: str | Any | None = None,
        *,
        width: int = 960,
        height: int = 640,
        state: dict | None = None,
        theme: str | None = None,
    ) -> bytes:
        """Render the widget headlessly and return PNG bytes. Does not keep ``state``."""
        from .snapshot import snapshot_widget

        return snapshot_widget(
            self, path, width=width, height=height, state=state, theme=theme
        )

    @command
    def volume_get(self, msg: object, buffers: list[bytes]) -> tuple[object, list[bytes]]:
        """Read one allowlisted zarr file (optional byte range) for the Inspect cube."""
        from .volume_comm import VolumeReadError, parse_volume_get_msg, read_volume_bytes

        if self._volume_store_root is None:
            return {"ok": False, "status": 404, "error": "no volume store"}, []
        try:
            rel, range_spec = parse_volume_get_msg(msg)
            outcome = read_volume_bytes(
                self._volume_store_root,
                self._volume_allow_prefixes,
                rel,
                range_spec,
            )
        except VolumeReadError as exc:
            return {"ok": False, "status": exc.status, "error": exc.message}, []
        except Exception as exc:  # noqa: BLE001 — comm must always reply
            return {"ok": False, "status": 500, "error": str(exc)}, []
        if not outcome.ok:
            return {"ok": False, "status": outcome.status, "error": outcome.error or "read failed"}, []
        return {"ok": True, "status": outcome.status}, [outcome.data]

    def _set_gene_source(self, source: Any, meta: list[dict[str, Any]]) -> None:
        self._gene_source = source
        self._gene_name_set = {str(m["name"]) for m in meta}
        self._gene_meta = {str(m["name"]): dict(m) for m in meta}

    def _gene_range(self, name: str) -> dict[str, Any]:
        """``{"name", "vmin", "vmax"}`` of one catalog gene, computed once on demand."""
        meta = self._gene_meta.get(name)
        if not meta or "vmax" not in meta:
            meta = gene_slices(self._gene_source, [name])[0][0]
            self._gene_meta[name] = meta
        return meta

    @command
    def _gene_get(self, msg: object, buffers: list[bytes]) -> tuple[object, list[bytes]]:
        """Normalized sparse slices for up to ``GENE_FETCH_MAX_NAMES`` catalog genes.

        Reply ``genes`` lists ``{"name", "vmin", "vmax", "nnz"}`` in request order;
        buffer 0 is every gene's int32 rows and buffer 1 its float32 values, concatenated.
        """
        names = msg.get("names") if isinstance(msg, dict) else None
        if (
            not isinstance(names, list)
            or not 0 < len(names) <= GENE_FETCH_MAX_NAMES
            or not all(isinstance(n, str) for n in names)
        ):
            return {
                "ok": False,
                "status": 400,
                "error": f"names must list 1 to {GENE_FETCH_MAX_NAMES} gene names",
            }, []
        unknown = [n for n in names if n not in self._gene_name_set]
        if unknown:
            return {"ok": False, "status": 404, "error": f"not in the gene catalog: {unknown}"}, []
        try:
            slices = gene_slices(self._gene_source, names)
        except Exception as exc:  # noqa: BLE001 — comm must always reply
            return {"ok": False, "status": 500, "error": str(exc)}, []
        genes = []
        for meta, rows, _ in slices:
            self._gene_meta[str(meta["name"])] = meta
            genes.append({**meta, "nnz": int(rows.size)})
        rows = np.concatenate([r for _, r, _ in slices]).astype(np.int32, copy=False)
        vals = np.concatenate([v for _, _, v in slices]).astype(np.float32, copy=False)
        return {"ok": True, "genes": genes}, [rows.tobytes(), vals.tobytes()]

    def set_neighbor_graphs(self, *args: Any, **kwargs: Any) -> None:
        """Removed: neighborhood expand is client-side.

        Kept as a no-op raising so old notebooks fail clearly.
        """
        raise RuntimeError(
            "set_neighbor_graphs was removed; LandmarksWidget builds neighborhoods "
            "in the browser from coordinates (no obsp graphs)"
        )

    def set_points(self, x: Any, y: Any) -> None:
        """Move the scatter points; colour stays on ``color``."""
        x_arr = np.asarray(x, dtype=np.float64).ravel()
        y_arr = np.asarray(y, dtype=np.float64).ravel()
        if x_arr.shape != y_arr.shape:
            raise ValueError("x and y must have the same shape")
        n = int(self._data_x.shape[0])
        if x_arr.shape[0] != n:
            raise ValueError(f"expected {n} points, got {x_arr.shape[0]}; rebuild the widget to change the cell count")
        xmin, xmax = self.x_bounds
        ymin, ymax = self.y_bounds
        points = np.frombuffer(base64.b64decode(self.points_data), dtype=np.float32).reshape(n, 4).copy()
        points[:, 0] = 2.0 * (x_arr - xmin) / (xmax - xmin) - 1.0
        points[:, 1] = 2.0 * (y_arr - ymin) / (ymax - ymin) - 1.0
        self._data_x = x_arr
        self._data_y = y_arr
        self.points_data = _encode_f32(points)
        self._persist_annotations()

    def set_expression(self, expr: Any) -> None:
        """Replace the gene catalog from a table (view-only).

        Every column becomes a gene; it preloads under the eager size limit and
        loads on demand above it, like ``genes=``.
        """
        x = getattr(self, "_data_x", None)
        if x is None:
            raise RuntimeError("internal point cache missing")
        frame = as_frame(expr)
        names = [str(c) for c in frame.columns]
        n = int(x.shape[0])
        if names and len(frame) != n:
            raise ValueError(f"expr rows {len(frame)} != n_points {n}")
        self._expr_frame = frame
        mat = (
            np.column_stack([np.asarray(frame[c].to_numpy(), dtype=np.float64) for c in names])
            if names
            else np.zeros((n, 0))
        )
        source = AnnData(X=mat, var=pd.DataFrame(index=pd.Index(names, dtype=str)))
        meta, payload = gene_catalog(source, names, n)
        with self.hold_sync():
            self._set_gene_source(source, meta)
            for key, value in self._map_gene_payload(payload).items():
                setattr(self, key, value)
            known = self._gene_name_set
            self._sync_derived_color_views()
            self.active_genes = [g for g in (self.active_genes or []) if g in known]
            logged = expression_is_log_scaled(getattr(self, "_adata", None))
            if not logged and names:
                logged = expression_is_log_scaled(sample=mat[:, 0])
            self.gene_expression_logged = bool(logged)
            if logged:
                self._patch_look(gene_log1p=False)
            self._refresh_color_options()

    @traitlets.observe("active_genes")
    def _on_active_genes(self, change: dict) -> None:
        if change.get("new") == change.get("old"):
            return
        if self._color_derived_sync:
            genes = list(self.active_genes or [])
            basis = str(self._state().get("raster_basis") or "composition")
            if genes and basis != "genes":
                self._patch_color_state(raster_basis="genes")
            return
        warn_deprecated_trait("active_genes")
        genes = list(change.get("new") or [])
        if len(genes) == 1:
            self.color = genes[0]
        elif genes:
            self.color = genes
        else:
            self.color = ""

    @traitlets.observe("active_category")
    def _on_active_category(self, change: dict) -> None:
        if change.get("new") == change.get("old"):
            return
        if self._color_derived_sync:
            return
        warn_deprecated_trait("active_category")
        self.color = str(change.get("new") or "")

    @traitlets.observe("_look")
    def _on_look_changed(self, change: dict) -> None:
        if change.get("new") == change.get("old"):
            return
        look = self._look_state()
        dims = look.get("raster_embedding_dims")
        if dims is not None:
            self._pack_embedding_values()

    def set_render_mode(self, mode: str) -> None:
        """Switch canvas between point scatter and spatial raster bins."""
        m = str(mode or "points").lower()
        if m not in ("points", "raster"):
            raise ValueError("render_mode must be 'points' or 'raster'")
        genes = list(self.active_genes or [])
        state = self._state()
        basis = str(state.get("raster_basis") or "composition")
        color_mode = str(state.get("color_mode") or "")
        emb_key = str(state.get("raster_embedding_key") or "")
        gene_intent = bool(genes) or basis == "genes" or color_mode == "continuous"
        embed_intent = (
            basis == "embedding" or color_mode == "embedding"
        ) and bool(emb_key)
        if m == "raster":
            if gene_intent:
                self._patch_color_state(raster_basis="genes", color_mode="continuous")
            elif embed_intent:
                self._patch_color_state(raster_basis="embedding", color_mode="embedding")
            else:
                self._patch_color_state(raster_basis="composition", color_mode="categorical")
        else:
            if gene_intent:
                self._patch_color_state(color_mode="continuous")
            elif basis == "embedding" or color_mode == "embedding":
                self._patch_color_state(color_mode="embedding")
            else:
                self._patch_color_state(color_mode="categorical")
        if m == "raster" and str(self.selected_kind or "") == "type":
            self.selected_kind = ""
            self.selected_index = -1
            self.selected_type_indices = []
        self.render_mode = m

    def set_raster_basis(
        self,
        *,
        genes: str | None = None,
        embedding: str | None = None,
        composition: str | None = None,
    ) -> None:
        """Select bin aggregation basis (genes / embedding / composition).

        Bin feature matrices are built in the browser; this only updates traits.
        """
        chosen = sum(x is not None for x in (genes, embedding, composition))
        if chosen != 1:
            raise ValueError("pass exactly one of genes=, embedding=, composition=")
        if genes is not None:
            self._patch_color_state(raster_basis="genes", color_mode="continuous")
            current = normalize_color_value(self.color)
            if not current:
                self.color = list(self.active_genes or []) or ""
        elif embedding is not None:
            key = str(embedding)
            known = list((self._color_options or {}).get("embeddings") or {})
            if key and known and key not in known:
                raise ValueError(f"unknown embedding key {key!r}; choose from {list(known)}")
            self.color = key or str(self._state().get("raster_embedding_key") or "")
        else:
            self._patch_color_state(raster_basis="composition", color_mode="categorical")
            if composition:
                self.color = str(composition)

    def clear_raster_query(self) -> None:
        """Clear the pinned similarity query bin."""
        self.raster_query_bin = -1

    def _embedding_rgb_dims(self, n_dims: int) -> list[int]:
        """Dims mapped to RGB for point coloring (≤3). Empty trait → first three."""
        n_dims = int(n_dims)
        if n_dims <= 0:
            return []
        raw = [int(d) for d in (self._look_state().get("raster_embedding_dims") or [])]
        picked: list[int] = []
        seen: set[int] = set()
        for d in raw:
            if d < 0 or d >= n_dims or d in seen:
                continue
            seen.add(d)
            picked.append(d)
            if len(picked) >= 3:
                break
        if not picked:
            picked = list(range(min(3, n_dims)))
        return picked[:3]

    def _pack_embedding_values(self) -> None:
        """Pack ≤3 embedding dims as display-normalized [0, 1] for point RGB."""
        import base64
        import numpy as np

        adata = getattr(self, "_adata", None)
        key = str(self._state().get("raster_embedding_key") or "")
        n = int(getattr(self, "_data_x").shape[0])
        if adata is None or not key or key not in getattr(adata, "obsm", {}):
            self._embedding_values = ""
            self._embedding_channel_labels = []
            return
        mat = np.asarray(adata.obsm[key], dtype=np.float64)
        if mat.ndim == 1:
            mat = mat.reshape(-1, 1)
        if mat.shape[0] != n:
            self._embedding_values = ""
            self._embedding_channel_labels = []
            return
        dims = self._embedding_rgb_dims(mat.shape[1])
        if not dims:
            self._embedding_values = ""
            self._embedding_channel_labels = []
            return
        cols: list[Any] = []
        labels: list[str] = []
        for d in dims:
            norm, _vmin, _vmax = _normalize_column(mat[:, d])
            cols.append(norm.astype(np.float32, copy=False))
            labels.append(str(int(d)))
        packed = np.column_stack(cols).ravel(order="F")
        self._embedding_values = base64.b64encode(packed.tobytes()).decode("ascii")
        self._embedding_channel_labels = labels

    def _pack_embedding_matrix(self) -> None:
        """Pack full raw ``obsm[key]`` for client-side raster aggregation."""
        import base64
        import numpy as np

        adata = getattr(self, "_adata", None)
        key = str(self._state().get("raster_embedding_key") or "")
        n = int(getattr(self, "_data_x").shape[0])
        if adata is None or not key or key not in getattr(adata, "obsm", {}):
            self._embedding_matrix = ""
            self._embedding_matrix_dim = 0
            return
        mat = np.asarray(adata.obsm[key], dtype=np.float32)
        if mat.ndim == 1:
            mat = mat.reshape(-1, 1)
        if mat.shape[0] != n:
            self._embedding_matrix = ""
            self._embedding_matrix_dim = 0
            return
        packed = np.ascontiguousarray(mat, dtype=np.float32)
        self._embedding_matrix = base64.b64encode(packed.ravel(order="C").tobytes()).decode(
            "ascii"
        )
        self._embedding_matrix_dim = int(packed.shape[1])

    @traitlets.observe("_color_state")
    def _on_color_state_pack(self, change: dict) -> None:
        if change.get("new") == change.get("old"):
            return
        self._pack_embedding_values()
        old = change.get("old") or {}
        new = change.get("new") or {}
        if old.get("raster_embedding_key") != new.get("raster_embedding_key"):
            self._pack_embedding_matrix()

    @traitlets.validate("color")
    def _validate_color(self, proposal: dict) -> str | list[str]:
        value = normalize_color_value(proposal["value"])
        if not value:
            return value
        if isinstance(value, list):
            for gene in value:
                if gene not in self._gene_name_set:
                    if gene in set(map(str, self._adata.var_names)):
                        raise ColorValueError(
                            f"gene {gene!r} is not in this widget's gene catalog; "
                            "rebuild it with genes=None or a list that includes it"
                        )
                    raise ColorKeyError(f"{gene!r} is not a gene of this widget")
            return value
        self._color_source(str(value))
        return value

    def _color_source(self, key: str) -> str:
        """Classify ``key`` as category, numeric, gene, or embedding; raise if unknown."""
        import pandas as pd

        obs = self._adata.obs
        if key in obs.columns:
            series = obs[key]
            if pd.api.types.is_numeric_dtype(series) and not pd.api.types.is_bool_dtype(series):
                return "numeric"
            n_levels = int(series.nunique(dropna=False))
            if n_levels > _MAX_LEVELS:
                raise ColorValueError(
                    f"obs column {key!r} has {n_levels} levels; at most {_MAX_LEVELS} can be coloured"
                )
            return "category"
        if key in self._gene_name_set:
            return "gene"
        emb = _discover_embedding_keys(self._adata)
        if key in emb:
            return "embedding"
        if key in set(map(str, self._adata.var_names)):
            raise ColorValueError(
                f"gene {key!r} is not in this widget's gene catalog; rebuild it with genes=None or a list that includes it"
            )
        raise ColorKeyError(
            f"{key!r} is neither an adata.obs column, gene, nor embedding key of this widget"
        )

    def notify_change(self, change: Any) -> None:
        if change.get("name") != "color":
            super().notify_change(change)
            return
        with self.hold_sync():
            super().notify_change(change)

    @traitlets.observe("color")
    def _on_color(self, change: dict) -> None:
        value = normalize_color_value(change["new"])
        self._refresh_color_options()
        if not value:
            self._sync_derived_color_views()
            return
        if self.selected_kind == "type":
            self.selected_kind = ""
            self.selected_index = -1
        self.selected_type_indices = []
        if isinstance(value, list):
            self._show_gene_blend(value)
        else:
            key = str(value)
            source = self._color_source(key)
            if source == "gene":
                self._show_gene(key)
            elif source == "numeric":
                self._show_numeric_column(key)
            elif source == "embedding":
                self._show_embedding(key)
            else:
                self._show_category_column(key)
        self._sync_derived_color_views()
        self._refresh_color_options()

    def _show_gene(self, key: str) -> None:
        meta = self._gene_range(key)
        self._patch_color_state(
            color_mode="continuous",
            raster_basis="genes",
            legend_title=key,
            legend_labels=[],
        )
        self._patch_look(
            color_vmin=float(meta.get("vmin", 0.0)),
            color_vmax=float(meta.get("vmax", 1.0)),
        )

    def _show_gene_blend(self, genes: list[str]) -> None:
        title = ", ".join(genes)
        vmin, vmax = 0.0, 1.0
        if len(genes) == 1:
            meta = self._gene_range(genes[0])
            vmin = float(meta.get("vmin", 0.0))
            vmax = float(meta.get("vmax", 1.0))
        self._patch_color_state(
            color_mode="continuous",
            raster_basis="genes",
            legend_title=title,
            legend_labels=[],
        )
        self._patch_look(color_vmin=vmin, color_vmax=vmax)

    def _show_embedding(self, key: str) -> None:
        self._patch_color_state(
            color_mode="embedding",
            raster_basis="embedding",
            raster_embedding_key=key,
            legend_title=key,
            legend_labels=[],
        )
        self._pack_embedding_values()
        self._pack_embedding_matrix()

    def _show_numeric_column(self, key: str) -> None:
        n = int(self._data_x.shape[0])
        vals = np.asarray(self._adata.obs[key], dtype=np.float64)
        look = self._look_state()
        if "color_diverging_override" in look:
            diverging = bool(look["color_diverging_override"])
        else:
            diverging = None
        palette, value_a, vmin, vmax, is_div = encode_numeric_obs_colors(
            vals, diverging=diverging
        )
        points = np.frombuffer(base64.b64decode(self.points_data), dtype=np.float32).reshape(n, 4).copy()
        points[:, 2] = value_a
        self.points_data = _encode_f32(points)
        self._patch_color_state(
            color_mode="obs",
            raster_basis="composition",
            legend_labels=[],
            legend_title=key,
        )
        self._patch_look(
            point_palette=list(palette),
            color_vmin=float(vmin),
            color_vmax=float(vmax),
            color_diverging=is_div,
        )
        self._data_labels = None

    def _show_category_column(self, key: str) -> None:
        n = int(self._data_x.shape[0])
        frame = as_frame(self._adata.obs[[key]])
        (meta,), codes_b64, label_arrays = encode_category_bundle(
            frame, [key], color_maps=_color_maps_from_uns(self._adata)
        )
        cols = list(self._category_columns or [])
        packed = (
            np.frombuffer(base64.b64decode(self._category_codes), dtype=np.int32).reshape(len(cols), n)
            if cols and self._category_codes
            else np.empty((0, n), dtype=np.int32)
        )
        codes = np.frombuffer(base64.b64decode(codes_b64), dtype=np.int32)
        idx = next((i for i, c in enumerate(cols) if c.get("name") == key), -1)
        if idx < 0:
            cols.append(meta)
            packed = np.vstack([packed, codes[None, :]])
        elif cols[idx] != meta or not np.array_equal(packed[idx], codes):
            cols[idx] = meta
            packed = packed.copy()
            packed[idx] = codes
        else:
            packed = None
        if packed is not None:
            self._category_codes = base64.b64encode(np.ascontiguousarray(packed).tobytes()).decode("ascii")
            self._category_columns = cols
        self._data_label_arrays[key] = label_arrays[key]
        self._data_labels = label_arrays[key]
        self._patch_color_state(
            color_mode="categorical",
            raster_basis="composition",
            legend_title=key,
            legend_labels=list(meta["labels"]),
        )
        self._patch_look(point_palette=list(meta["palette"]))

    def category_colors(self, column: str | None = None) -> dict[str, str]:
        """Label -> hex colour of a categorical column, as the map draws it.

        Defaults to the active category. Use it to colour other views (plots,
        the cube) the same way as the points.
        """
        name = column or self.active_category
        for meta in self._category_columns:
            if meta.get("name") == name:
                return {
                    str(label): str(color)
                    for label, color in zip(meta["labels"], meta["palette"])
                }
        raise KeyError(f"{name!r} is not a categorical column of this widget")

    def clear_selections(self) -> None:
        """Deprecated. Selections are gone. This clears the shim trait only."""
        warnings.warn(
            "LandmarksWidget.clear_selections is deprecated and will be removed in 3.0; "
            "assign ``clear_landmarks`` instead (selections are shape landmarks).",
            DeprecationWarning,
            stacklevel=2,
        )
        self._selection_shim = True
        try:
            self.selections = []
        finally:
            self._selection_shim = False
        if self.selected_kind == "selection":
            self.selected_kind = ""
            self.selected_index = -1

    def clear_landmarks(self) -> None:
        """Remove every landmark from the widget."""
        self.landmarks = []
        if self.selected_kind == "landmark":
            self.selected_kind = ""
            self.selected_index = -1

    def clear(self) -> None:
        """Remove every landmark and neighborhood."""
        self.landmarks = []
        self.neighborhoods = []
        if self.selected_kind in ("landmark", "neighborhood", "selection"):
            self.selected_kind = ""
            self.selected_index = -1

    def select_type(self, index: int) -> None:
        """Focus one category group in the active set (replaces a multi-select union).

        The browser may set ``selected_type_indices`` to several groups; this
        helper is the notebook path for single-group focus without fighting
        front-end sync.
        """
        idx = int(index)
        with self.hold_sync():
            if idx < 0:
                self.selected_kind = ""
                self.selected_index = -1
                self.selected_type_indices = []
            else:
                self.selected_kind = "type"
                self.selected_index = idx
                self.selected_type_indices = [idx]

    def cells_in(self, name: str) -> "pd.Index":
        """``obs_names`` of the cells in a landmark or neighborhood.

        ``name`` is the annotation's display name (or its ``uid``), or
        ``"focus"`` for the focused landmark, neighborhood, or category groups.
        A hidden landmark still returns its cells. Raises ``KeyError`` for an
        unknown name. Write a column with
        ``adata.obs[key] = adata.obs_names.isin(w.cells_in(name))``.
        """
        names = pd.Index(self._obs_names)
        if name == "focus":
            return names[self._focus_mask()]
        mask = cells_mask(
            name,
            list(self.landmarks or []),
            list(self.neighborhoods or []),
            self._data_x,
            self._data_y,
            self._adata.obs,
        )
        if mask is None:
            known = [str(lm.get("name") or lm.get("id")) for lm in self.landmarks or []]
            known += [str(rule.get("name")) for rule in self.neighborhoods or []]
            raise KeyError(f"no annotation {name!r}; known names: {known} (or 'focus')")
        return names[np.asarray(mask, dtype=bool)]

    def get_obs_names(self, region: str) -> "pd.Index":
        """Deprecated. Use ``cells_in``."""
        warnings.warn(
            "LandmarksWidget.get_obs_names is deprecated and will be removed in 3.0; "
            "assign ``cells_in`` instead (obs names of a landmark or neighborhood).",
            DeprecationWarning,
            stacklevel=2,
        )
        return self.cells_in(region)

    def _on_selections(self, change: dict[str, Any]) -> None:
        if self._selection_shim:
            return
        incoming = list(change.get("new") or [])
        if not incoming:
            return
        warnings.warn(
            "LandmarksWidget.selections is deprecated and will be removed in 3.0; "
            "assign ``landmarks`` instead (a drawn region is a shape landmark).",
            DeprecationWarning,
            stacklevel=2,
        )
        converted = [lm for sel in incoming if (lm := selection_to_landmark(sel)) is not None]
        self._selection_shim = True
        try:
            if converted:
                self.landmarks = [normalize_landmark(lm) for lm in list(self.landmarks or [])] + converted
            self.selections = []
        finally:
            self._selection_shim = False

    def _on_annotations_changed(self, _change: dict[str, Any] | None = None) -> None:
        self._persist_annotations()

    def _persist_annotations(self) -> None:
        sdata = getattr(self, "_sdata", None)
        if sdata is None or self._persisting:
            return
        if not needs_persist(
            sdata,
            self._adata,
            list(self.landmarks or []),
            list(self.neighborhoods or []),
            None if self.pseudospace is None else list(self.pseudospace),
        ):
            return
        self._persisting = True
        try:
            write, delete = apply_annotations(
                sdata,
                self._adata,
                list(self.landmarks or []),
                list(self.neighborhoods or []),
                coordinate_system=self._coordinate_system,
                pseudospace=None if self.pseudospace is None else list(self.pseudospace),
                x=self._data_x,
                y=self._data_y,
            )
            flush_zarr(sdata, write, delete)
        finally:
            self._persisting = False

    def _focus_mask(self) -> "np.ndarray":
        n = int(self._data_x.shape[0])
        none = np.zeros(n, dtype=bool)
        kind = str(self.selected_kind or "")
        idx = int(self.selected_index)
        if kind == "landmark":
            landmarks = list(self.landmarks or [])
            if idx < 0 or idx >= len(landmarks):
                return none
            return landmark_mask(normalize_landmark(landmarks[idx]), self._data_x, self._data_y)
        if kind == "neighborhood":
            rules = list(self.neighborhoods or [])
            if idx < 0 or idx >= len(rules):
                return none
            return neighborhood_mask(
                rules[idx],
                [normalize_landmark(lm) for lm in self.landmarks or []],
                self._data_x,
                self._data_y,
                self._adata.obs,
            )
        if kind != "type":
            return none
        indices = list(self.selected_type_indices or [])
        if not indices and int(self.selected_index) >= 0:
            indices = [int(self.selected_index)]
        cols = list(self._category_columns or [])
        col_idx = next((i for i, c in enumerate(cols) if c.get("name") == self.active_category), -1)
        if not indices or col_idx < 0 or not self._category_codes:
            return none
        raw = np.frombuffer(base64.b64decode(self._category_codes), dtype=np.int32)
        if raw.size < n * len(cols):
            return none
        codes = raw[col_idx * n : (col_idx + 1) * n]
        return np.isin(codes, [int(i) for i in indices if int(i) >= 0])


_PUBLIC_TRAITS: dict[str, str] = {
    "color": "obs column, gene, gene list (blend), or obsm embedding key; assign to recolour (raises ColorKeyError / ColorValueError).",
    "selections": "Deprecated: geometry assignments become shape landmarks; removed in 3.0.",
    "landmarks": "Landmarks (point, line, spline, shape) as dicts with uid, name and vertices. Saved into SpatialData.",
    "cells_in": "pd.Index of obs_names in a landmark or neighborhood name, or 'focus'; KeyError on unknown names.",
    "pseudospace": "Per-cell position along the ordered pseudospace group, one float per adata.obs_names row (pd.Series(w.pseudospace, index=adata.obs_names)). None when grouping is off or the group has fewer than 2 landmarks. Outside cells are NaN. The browser writes it. Read it, don't set it.",
    "selected_kind": "Kind of the focused item: landmark, neighborhood, type, or empty.",
    "selected_index": "Index of the focused item within its kind, or -1.",
    "selected_type_indices": "Focused category label indices when selected_kind is type.",
    "inspect_cx": "Inspect window centre x in spatial units, or None before placement; set it to move the window and the open cube.",
    "inspect_cy": "Inspect window centre y in spatial units, or None before placement; set it to move the window and the open cube.",
    "inspect_size_um": "Inspect window side length in µm.",
    "inspect_open": "Whether the Inspect cube is open; True opens it at inspect_cx/cy, or at the volume centre when no window is placed; False closes it and exits Inspect. ValueError without a 3D image.",
    "state": "JSON view of camera, cells, image, z, tab, and inspect. Partial dicts merge; a dict with every top-level key replaces. color stays on w.color. Bad keys or ranges raise StateError and leave the widget unchanged.",
    "save_state": "Write w.state as JSON and return the path.",
    "load_state": "Read a JSON state file into w.state and return the live dict.",
    "snapshot": "Headless PNG of the widget render, including the Inspect cube. Optional path writes the file. Does not keep a temporary state.",
    "volume": "The 3D image behind the Inspect cube (image path, cell polygons path and size, voxel size, origin, contrast); {} without one. Read it, don't set it.",
    "volume_cut": "Cube cut box [x0, x1, y0, y1, z0, z1] in µm; the browser writes it on slider release, assign it to cut from Python.",
    "active_category": "Deprecated: derived from color; removed in 3.0.",
    "active_genes": "Deprecated: derived from color; removed in 3.0.",
    "category_colors": "Label to hex colour map of a categorical column as drawn.",
    "clear_selections": "Deprecated: clears the selections shim; removed in 3.0.",
    "clear_landmarks": "Remove every landmark.",
    "clear": "Remove every landmark and neighborhood.",
    "select_type": "Focus one category group of the active column.",
    "get_obs_names": "Deprecated: use cells_in; removed in 3.0.",
    "set_points": "Move the scatter points to new x/y; colour is set with color.",
    "set_expression": "Replace the gene catalogue from a table.",
    "set_render_mode": "Switch between points and raster bins.",
    "set_raster_basis": "Pick the raster aggregation basis: genes, embedding or composition.",
    "clear_raster_query": "Clear the pinned raster similarity query.",
}


LandmarksWidget.__doc__ = (
    (LandmarksWidget.__doc__ or "").rstrip() + "\n\n" + _LANDMARKS_API_DOC
)
