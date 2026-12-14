"""Landmarks and neighborhood rules stored on a SpatialData.

Landmarks are geometry. Neighborhoods are rules ``{seeds, mode, k|r}``.
Cell membership is a boolean ``obs`` column recomputed at save time, never a
stored index list. The widget replaces elements by name in the coordinate
system it plots in, with an identity transform.

See ``docs/landmarks-spatialdata-contract.md``.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any

import numpy as np
import pandas as pd

from .measure import buffer_polygon, cardinal_sample
from .selection import points_in_polygon
from .spatialdata_landmarks import DEFAULT_POINT_RADIUS

POINTS_ELEMENT = "milume_landmarks_points"
SHAPES_ELEMENT = "milume_landmarks_shapes"
LINES_ELEMENT = "milume_landmarks_lines"
SHAPE_ELEMENTS = (POINTS_ELEMENT, SHAPES_ELEMENT, LINES_ELEMENT)
PSEUDOSPACE_COLUMN = "milume_pseudospace"
UNS_KEY = "milume"
_THIN = 1e-6
_LANDMARK_TYPES = frozenset({"point", "line", "spline", "shape"})


def new_uid() -> str:
    return uuid.uuid4().hex


def membership_column(name: str) -> str:
    """``milume_<name>`` with characters outside ``[0-9A-Za-z_]`` replaced."""
    text = str(name).strip() or "annotation"
    safe = re.sub(r"[^0-9A-Za-z_]+", "_", text).strip("_") or "annotation"
    return f"milume_{safe}"[:240]


def normalize_landmark(raw: dict[str, Any]) -> dict[str, Any]:
    """One landmark dict. ``uid`` is stable. ``name`` is the label. ``id`` mirrors ``name``."""
    item = dict(raw)
    name = str(item.get("name") or item.get("id") or "landmark").strip() or "landmark"
    item["uid"] = str(item.get("uid") or new_uid())
    item["name"] = name
    item["id"] = name
    item["type"] = str(item.get("type") or "point")
    if item["type"] not in _LANDMARK_TYPES:
        item["type"] = "shape"
    return item


def normalize_neighborhood(raw: dict[str, Any]) -> dict[str, Any]:
    """One saved rule. Landmark seeds are kNN only."""
    item = dict(raw)
    seeds = dict(item.get("seeds") or {})
    kind = str(seeds.get("kind") or "")
    if kind not in ("cell_type", "landmark"):
        raise ValueError(f"neighborhood seeds.kind must be cell_type or landmark, got {kind!r}")
    mode = str(item.get("mode") or "knn")
    if kind == "landmark":
        mode = "knn"
    elif mode not in ("knn", "radius"):
        raise ValueError(f"neighborhood mode must be knn or radius, got {mode!r}")
    name = str(item.get("name") or "neighborhood").strip() or "neighborhood"
    out: dict[str, Any] = {
        "uid": str(item.get("uid") or new_uid()),
        "name": name,
        "seeds": seeds,
        "mode": mode,
        "k": int(item.get("k") or 12),
        "r": float(item.get("r") or 0.0),
    }
    if kind == "cell_type":
        out["seeds"] = {
            "kind": "cell_type",
            "column": str(seeds.get("column") or ""),
            "categories": [str(c) for c in (seeds.get("categories") or [])],
        }
    else:
        out["seeds"] = {"kind": "landmark", "uid": str(seeds.get("uid") or "")}
    return out


def _vertices(raw: Any) -> list[list[float]]:
    out: list[list[float]] = []
    for v in raw or []:
        if v is None or len(v) < 2:
            continue
        out.append([float(v[0]), float(v[1])])
    return out


def _ring(vertices: list[list[float]]) -> list[list[float]]:
    if len(vertices) >= 2 and vertices[0] == vertices[-1]:
        return vertices[:-1]
    return vertices


def square_vertices(cx: float, cy: float, size: float) -> list[list[float]]:
    half = float(size) / 2.0
    return [
        [cx - half, cy - half],
        [cx + half, cy - half],
        [cx + half, cy + half],
        [cx - half, cy + half],
    ]


def selection_to_landmark(sel: dict[str, Any]) -> dict[str, Any] | None:
    """Geometry selection to a shape landmark. Index lists have no geometry and return None."""
    from .selection import selection_display_vertices

    kind = str(sel.get("type") or "")
    extra: dict[str, Any] = {}
    if kind == "inspect":
        window = sel.get("window") or {}
        if "cx" not in window or "size_um" not in window:
            return None
        verts = square_vertices(float(window["cx"]), float(window["cy"]), float(window["size_um"]))
        extra["size_um"] = float(window["size_um"])
        cut = window.get("cut")
        if isinstance(cut, list):
            extra["cut"] = cut
    else:
        verts_t = selection_display_vertices(sel)
        verts = [[float(x), float(y)] for x, y in verts_t]
    if len(verts) < 3:
        return None
    name = str(sel.get("name") or sel.get("id") or "landmark")
    return normalize_landmark(
        {
            "uid": sel.get("uid"),
            "name": name,
            "type": "shape",
            "vertices": verts,
            "color": sel.get("color") or "",
            "tension": float(sel.get("tension") or 0.0),
            "buffer_width": float(sel.get("buffer_width") or 0.0),
            "buffer_side": str(sel.get("buffer_side") or "both"),
            **extra,
        }
    )


def _path_vertices(lm: dict[str, Any]) -> list[list[float]]:
    verts = _vertices(lm.get("vertices"))
    kind = str(lm.get("type") or "point")
    if kind == "spline":
        sampled = cardinal_sample(verts, float(lm.get("tension") or 0.0), n_per_seg=20, closed=False)
        return [[float(x), float(y)] for x, y in sampled]
    if kind == "shape":
        sampled = cardinal_sample(verts, float(lm.get("tension") or 0.0), n_per_seg=20, closed=True)
        return [[float(x), float(y)] for x, y in sampled]
    return verts


def _linestring(vertices: list[list[float]]):
    from shapely.geometry import LineString

    if len(vertices) < 2:
        raise ValueError("line landmarks need at least 2 vertices")
    return LineString(vertices)


def _polygon(vertices: list[list[float]]):
    from shapely.geometry import Polygon

    ring = _ring(vertices)
    if len(ring) < 3:
        raise ValueError("shape landmarks need at least 3 vertices")
    closed = ring + [ring[0]]
    return Polygon(closed)


def _landmark_region(lm: dict[str, Any]):
    """Shapely geometry whose interior is this landmark's cells, or None when it has none."""
    from shapely.geometry import Point

    kind = str(lm.get("type") or "point")
    width = float(lm.get("buffer_width") or 0.0)
    side = str(lm.get("buffer_side") or "both")
    verts = _vertices(lm.get("vertices"))
    if kind == "point":
        if not verts:
            return None
        radius = width if width > 0 else float(DEFAULT_POINT_RADIUS)
        return Point(verts[0][0], verts[0][1]).buffer(radius)
    if kind == "shape":
        poly = _polygon(verts)
        if width <= 0:
            return poly
        if side in ("left", "in"):
            inner = poly.buffer(-width)
            if inner.is_empty:
                return poly
            return poly.difference(inner)
        if side in ("right", "out"):
            return poly.buffer(width).difference(poly)
        return poly.boundary.buffer(width)
    if kind in ("line", "spline"):
        if width <= 0:
            return None
        line = _linestring(_path_vertices(lm) if kind == "spline" else verts)
        return buffer_polygon(
            line,
            "line",
            buffer_width=width,
            buffer_side=side if side in ("left", "right", "both") else "both",
        )
    return None


def landmark_mask(lm: dict[str, Any], x: Any, y: Any) -> np.ndarray:
    """Cells inside the shape, or inside its buffer when ``buffer_width`` > 0."""
    x_arr = np.asarray(x, dtype=float)
    y_arr = np.asarray(y, dtype=float)
    n = int(x_arr.shape[0])
    region = _landmark_region(lm)
    if region is None or region.is_empty:
        return np.zeros(n, dtype=bool)
    if str(lm.get("type") or "") == "shape" and float(lm.get("buffer_width") or 0.0) <= 0:
        return np.asarray(points_in_polygon(_ring(_vertices(lm.get("vertices"))), x_arr, y_arr), dtype=bool)
    from shapely import contains_xy

    return np.asarray(contains_xy(region, x_arr, y_arr), dtype=bool)


def _seed_mask(
    rule: dict[str, Any],
    landmarks: list[dict[str, Any]],
    x: Any,
    y: Any,
    obs: pd.DataFrame,
) -> np.ndarray:
    n = int(np.asarray(x).shape[0])
    seeds = rule["seeds"]
    if seeds["kind"] == "cell_type":
        column = seeds.get("column") or ""
        if column not in obs.columns:
            return np.zeros(n, dtype=bool)
        labels = obs[column].astype(str)
        want = set(seeds.get("categories") or [])
        return labels.isin(want).to_numpy()
    uid = str(seeds.get("uid") or "")
    for lm in landmarks:
        if str(lm.get("uid")) == uid or str(lm.get("name")) == uid:
            return landmark_mask(lm, x, y)
    return np.zeros(n, dtype=bool)


def _neighbor_mask(xy: np.ndarray, seed_mask: np.ndarray, *, mode: str, k: int, radius: float) -> np.ndarray:
    """Seeds plus their kNN or radius neighbors. Seeds are not queried as neighbors of themselves."""
    n = int(xy.shape[0])
    out = np.asarray(seed_mask, dtype=bool).copy()
    seed_idx = np.flatnonzero(out)
    if seed_idx.size == 0 or n == 0:
        return out
    from scipy.spatial import cKDTree

    tree = cKDTree(xy)
    if mode == "radius":
        if radius <= 0:
            return out
        for hits in tree.query_ball_point(xy[seed_idx], r=float(radius)):
            out[np.asarray(hits, dtype=int)] = True
        return out
    kk = int(k)
    if kk <= 0:
        return out
    take = min(kk + 1, n)
    _, idxs = tree.query(xy[seed_idx], k=take)
    idxs = np.atleast_2d(np.asarray(idxs, dtype=int))
    for row in idxs:
        for j in row:
            if 0 <= int(j) < n:
                out[int(j)] = True
    return out


def neighborhood_mask(
    rule: dict[str, Any],
    landmarks: list[dict[str, Any]],
    x: Any,
    y: Any,
    obs: pd.DataFrame,
) -> np.ndarray:
    rule = normalize_neighborhood(rule)
    seeds = _seed_mask(rule, landmarks, x, y, obs)
    xy = np.column_stack([np.asarray(x, dtype=float), np.asarray(y, dtype=float)])
    return _neighbor_mask(xy, seeds, mode=str(rule["mode"]), k=int(rule["k"]), radius=float(rule["r"]))


def _unique_column(name: str, used: set[str]) -> str:
    base = membership_column(name)
    if base == PSEUDOSPACE_COLUMN:
        base = f"{base}_annotation"
    column = base
    n = 2
    while column in used:
        column = f"{base}_{n}"
        n += 1
    used.add(column)
    return column


def _color_map(landmarks: list[dict[str, Any]]) -> dict[str, str]:
    colors: dict[str, str] = {}
    for lm in landmarks:
        color = lm.get("color")
        if color:
            colors[str(lm["name"])] = str(color)
    return colors


def _row(lm: dict[str, Any], *, order: int, radius: float | None = None) -> dict[str, Any]:
    row: dict[str, Any] = {
        "uid": str(lm["uid"]),
        "name": str(lm["name"]),
        "type": str(lm["type"]),
        "color": str(lm.get("color") or ""),
        "tension": float(lm.get("tension") or 0.0),
        "vertices": json.dumps(_vertices(lm.get("vertices"))),
        "buffer_width": float(lm.get("buffer_width") or 0.0),
        "buffer_side": str(lm.get("buffer_side") or "both"),
        "order": int(order),
        "size_um": float(lm["size_um"]) if lm.get("size_um") is not None else float("nan"),
        "cut": json.dumps(lm["cut"]) if isinstance(lm.get("cut"), list) else "",
    }
    if radius is not None:
        row["radius"] = float(radius)
    return row


def _frames(landmarks: list[dict[str, Any]], coordinate_system: str) -> dict[str, Any]:
    """Three Shapes frames, validated. Missing kinds are omitted."""
    from geopandas import GeoDataFrame
    from shapely.geometry import Point
    from spatialdata.models import ShapesModel
    from spatialdata.transformations import Identity

    points_rows: list[dict[str, Any]] = []
    point_geoms = []
    shape_rows: list[dict[str, Any]] = []
    shape_geoms = []
    line_rows: list[dict[str, Any]] = []
    line_geoms = []
    for order, raw in enumerate(landmarks):
        lm = normalize_landmark(raw)
        kind = lm["type"]
        if kind == "point":
            verts = _vertices(lm.get("vertices"))
            if not verts:
                continue
            width = float(lm.get("buffer_width") or 0.0)
            radius = width if width > 0 else float(DEFAULT_POINT_RADIUS)
            point_geoms.append(Point(verts[0][0], verts[0][1]))
            points_rows.append(_row(lm, order=order, radius=radius))
            continue
        if kind == "shape":
            shape_geoms.append(_polygon(_vertices(lm.get("vertices"))))
            shape_rows.append(_row(lm, order=order))
            continue
        if kind in ("line", "spline"):
            width = float(lm.get("buffer_width") or 0.0)
            path = _path_vertices(lm) if kind == "spline" else _vertices(lm.get("vertices"))
            line = _linestring(path)
            if width > 0:
                geom = buffer_polygon(
                    line,
                    "line",
                    buffer_width=width,
                    buffer_side=str(lm.get("buffer_side") or "both"),
                )
            else:
                geom = line.buffer(_THIN)
            if geom is None or geom.is_empty:
                continue
            line_geoms.append(geom)
            line_rows.append(_row(lm, order=order))
    transform = {coordinate_system: Identity()}
    frames: dict[str, Any] = {}
    for name, rows, geoms in (
        (POINTS_ELEMENT, points_rows, point_geoms),
        (SHAPES_ELEMENT, shape_rows, shape_geoms),
        (LINES_ELEMENT, line_rows, line_geoms),
    ):
        if not rows:
            continue
        gdf = GeoDataFrame(rows, geometry=geoms)
        gdf.index = gdf["uid"].astype(str)
        frames[name] = ShapesModel.parse(gdf, transformations=transform)
        ShapesModel.validate(frames[name])
    return frames


def _landmark_from_row(row: pd.Series) -> dict[str, Any]:
    verts = json.loads(row["vertices"]) if isinstance(row.get("vertices"), str) and row.get("vertices") else []
    lm: dict[str, Any] = {
        "uid": str(row["uid"]),
        "name": str(row["name"]),
        "id": str(row["name"]),
        "type": str(row["type"]),
        "vertices": verts,
        "color": str(row.get("color") or ""),
        "tension": float(row["tension"]) if pd.notna(row.get("tension")) else 0.0,
        "buffer_width": float(row["buffer_width"]) if pd.notna(row.get("buffer_width")) else 0.0,
        "buffer_side": str(row.get("buffer_side") or "both"),
    }
    if "size_um" in row and pd.notna(row.get("size_um")):
        lm["size_um"] = float(row["size_um"])
    cut = row.get("cut")
    if isinstance(cut, str) and cut.strip():
        lm["cut"] = json.loads(cut)
    return lm


def read_landmarks(sdata: Any) -> list[dict[str, Any]]:
    """Widget landmark dicts from the three milume shape elements, in ``order``."""
    found: list[tuple[int, dict[str, Any]]] = []
    shapes = getattr(sdata, "shapes", {}) or {}
    for name in SHAPE_ELEMENTS:
        if name not in shapes:
            continue
        gdf = shapes[name]
        for _, row in gdf.iterrows():
            order = int(row["order"]) if "order" in gdf.columns and pd.notna(row.get("order")) else 0
            found.append((order, _landmark_from_row(row)))
    found.sort(key=lambda item: item[0])
    return [lm for _, lm in found]


def _milume_block(raw: Any) -> dict[str, Any]:
    """``uns['milume']`` is a JSON string so zarr round-trips nested rules."""
    if isinstance(raw, str) and raw.strip():
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    if isinstance(raw, dict):
        return raw
    return {}


def read_neighborhoods(adata: Any) -> list[dict[str, Any]]:
    uns = getattr(adata, "uns", None)
    if not isinstance(uns, dict):
        return []
    block = _milume_block(uns.get(UNS_KEY))
    return [normalize_neighborhood(dict(rule)) for rule in block.get("neighborhoods") or []]


def _milume_uns(adata: Any) -> dict[str, Any]:
    return _milume_block(adata.uns.get(UNS_KEY))


def _assign_shapes(sdata: Any, frames: dict[str, Any]) -> tuple[list[str], list[str]]:
    write: list[str] = []
    delete: list[str] = []
    for name in SHAPE_ELEMENTS:
        if name in frames:
            sdata.shapes[name] = frames[name]
            write.append(name)
        elif name in sdata.shapes:
            del sdata.shapes[name]
            delete.append(name)
    return write, delete


def _membership(
    adata: Any,
    landmarks: list[dict[str, Any]],
    neighborhoods: list[dict[str, Any]],
    x: Any,
    y: Any,
) -> dict[str, str]:
    """Rewrite boolean membership columns. Return ``uid -> column``."""
    previous = dict(_milume_uns(adata).get("columns") or {})
    owned = set(previous.values())
    for column in list(adata.obs.columns):
        if column in owned and column != PSEUDOSPACE_COLUMN:
            adata.obs.drop(columns=[column], inplace=True)
    used: set[str] = set()
    columns: dict[str, str] = {}
    masks: list[tuple[str, np.ndarray]] = []
    for lm in landmarks:
        column = _unique_column(str(lm["name"]), used)
        columns[str(lm["uid"])] = column
        masks.append((column, landmark_mask(lm, x, y)))
    for rule in neighborhoods:
        column = _unique_column(str(rule["name"]), used)
        columns[str(rule["uid"])] = column
        masks.append((column, neighborhood_mask(rule, landmarks, x, y, adata.obs)))
    for column, mask in masks:
        adata.obs[column] = np.asarray(mask, dtype=bool)
    return columns


def _write_pseudospace(adata: Any, pseudospace: list[float] | None) -> None:
    if pseudospace is None:
        if PSEUDOSPACE_COLUMN in adata.obs.columns:
            adata.obs.drop(columns=[PSEUDOSPACE_COLUMN], inplace=True)
        return
    values = np.asarray(list(pseudospace), dtype=float)
    if values.shape[0] != adata.n_obs:
        raise ValueError(
            f"{PSEUDOSPACE_COLUMN} needs one value per cell, got {values.shape[0]} for {adata.n_obs}"
        )
    adata.obs[PSEUDOSPACE_COLUMN] = values


def needs_persist(
    sdata: Any,
    adata: Any,
    landmarks: list[dict[str, Any]] | None,
    neighborhoods: list[dict[str, Any]] | None,
    pseudospace: list[float] | None,
) -> bool:
    """False when there is nothing to write and no milume elements to refresh."""
    if landmarks or neighborhoods or pseudospace is not None:
        return True
    shapes = getattr(sdata, "shapes", {}) or {}
    if any(name in shapes for name in SHAPE_ELEMENTS):
        return True
    uns = getattr(adata, "uns", None)
    return isinstance(uns, dict) and bool(_milume_block(uns.get(UNS_KEY)))


def apply_annotations(
    sdata: Any,
    adata: Any,
    landmarks: list[dict[str, Any]] | None,
    neighborhoods: list[dict[str, Any]] | None,
    *,
    coordinate_system: str,
    pseudospace: list[float] | None = None,
    x: Any,
    y: Any,
) -> tuple[list[str], list[str]]:
    """Update in-memory shapes, membership columns, and ``uns['milume']``.

    Returns element names to write and element names to delete on disk.
    Running it again with the same inputs leaves the same elements and columns.
    """
    lms = [normalize_landmark(lm) for lm in (landmarks or [])]
    rules = [normalize_neighborhood(rule) for rule in (neighborhoods or [])]
    frames = _frames(lms, coordinate_system)
    write, delete = _assign_shapes(sdata, frames)
    columns = _membership(adata, lms, rules, x, y)
    _write_pseudospace(adata, pseudospace)
    block = {
        "neighborhoods": rules,
        "colors": _color_map(lms),
        "columns": columns,
        "coordinate_system": coordinate_system,
    }
    adata.uns[UNS_KEY] = json.dumps(block)
    table_key = _table_key(sdata, adata)
    if table_key is not None:
        write.append(table_key)
    return write, delete


def _table_key(sdata: Any, adata: Any) -> str | None:
    tables = getattr(sdata, "tables", None) or {}
    for key, table in tables.items():
        if table is adata:
            return str(key)
    if len(tables) == 1:
        return str(next(iter(tables)))
    return None


def _materialize_table(sdata: Any, name: str) -> None:
    """Load a zarr-backed table into memory so its folder can be replaced."""
    tables = getattr(sdata, "tables", {}) or {}
    if name not in tables:
        return
    table = tables[name]
    matrix = table.X
    if hasattr(matrix, "compute"):
        table.X = matrix.compute()


def _element_dir(sdata: Any, name: str):
    root = getattr(sdata, "path", None)
    if root is None:
        return None
    from pathlib import Path

    root = Path(root)
    for kind in ("shapes", "tables", "points"):
        group = getattr(sdata, kind, {}) or {}
        if name in group:
            return root / kind / name
    return None


def flush_zarr(sdata: Any, write: list[str], delete: list[str]) -> None:
    """Write changed elements when ``sdata`` is zarr-backed.

    SpatialData 0.8 refuses ``write_element(..., overwrite=True)`` when the
    element folder already exists inside the open store (discussion 520).
    Remove that folder, then ``write_element`` creates it again. In-memory
    stores stop here.
    """
    import shutil

    if getattr(sdata, "path", None) is None:
        return
    for name in delete:
        if sdata.get(name) is not None:
            continue
        folder = None
        from pathlib import Path

        root = Path(sdata.path)
        for kind in ("shapes", "tables"):
            candidate = root / kind / name
            if candidate.exists():
                folder = candidate
                break
        if folder is not None:
            shutil.rmtree(folder)
        try:
            sdata.delete_element_from_disk(name)
        except Exception:
            continue
    for name in dict.fromkeys(write):
        _materialize_table(sdata, name)
        folder = _element_dir(sdata, name)
        if folder is not None and folder.exists():
            shutil.rmtree(folder)
        sdata.write_element(name, overwrite=True)


def cells_mask(
    name: str,
    landmarks: list[dict[str, Any]],
    neighborhoods: list[dict[str, Any]],
    x: Any,
    y: Any,
    obs: pd.DataFrame,
) -> np.ndarray | None:
    """Boolean mask for a landmark or neighborhood ``name``, or None when unknown."""
    key = str(name)
    for lm in landmarks:
        if str(lm.get("name") or lm.get("id")) == key or str(lm.get("uid")) == key:
            return landmark_mask(normalize_landmark(lm), x, y)
    for rule in neighborhoods:
        if str(rule.get("name")) == key or str(rule.get("uid")) == key:
            return neighborhood_mask(normalize_neighborhood(rule), [normalize_landmark(lm) for lm in landmarks], x, y, obs)
    return None


def coordinate_system_name(sdata: Any, adata: Any, spatial_key: str) -> str:
    from .spatial_units import _coordinate_system_for_obsm

    name = _coordinate_system_for_obsm(sdata, spatial_key=spatial_key, adata=adata)
    if name:
        return name
    systems = list(getattr(sdata, "coordinate_systems", []) or [])
    if spatial_key in systems:
        return spatial_key
    if "global" in systems or not systems:
        return "global"
    return str(systems[0])
