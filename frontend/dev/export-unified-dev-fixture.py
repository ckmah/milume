#!/usr/bin/env python3
"""Write the unified synthetic 3D SpatialData store and landmarks-volume harness JSON.

Regenerate with:

    cd frontend && npm run dev:fixture:volume

The store is ``landmarks-volume/public/dev.sdata.zarr``. Physical extent is
750 x 750 x 64 µm at 1 µm voxels. A sparse pocket at the origin keeps the
three Inspect e2e cells. PanCK-only spheres sit near the field centre so a
300 µm Inspect window opened from the fitted map still sees them. The rest of
the field holds tissue with DAPI, PanCK, and CD3, cell labels, per-plane
polygons, transcripts, and a table with ``cell_type``, ``region``, and gene
columns.
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import anndata as ad
import geopandas as gpd
import numpy as np
import pandas as pd
import spatialdata as sd
from shapely.geometry import Polygon
from spatialdata.models import Image3DModel, Labels3DModel, PointsModel, ShapesModel, TableModel
from spatialdata.transformations import Identity

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from milume import LandmarksWidget  # noqa: E402
from milume.fixture_export import FIXTURE_SYNC_KEYS  # noqa: E402
from milume.volume_source import image_contrast_limits  # noqa: E402

DEV = Path(__file__).resolve().parent
PUBLIC = DEV / "landmarks-volume" / "public"
STORE_NAME = "dev.sdata.zarr"
OUT = DEV / "landmarks-volume-fixture.json"

XY_UM = 750
Z_UM = 64
SHAPE_ZYX = (Z_UM, XY_UM, XY_UM)
CHANNELS = ("DAPI", "PanCK", "CD3")
GENES = ("KRT8", "CD3E", "PTPRC")
VOLUME_KEYS = ["volume", "volume_cell_rows", "volume_cut", "inspect_size_um"]

# Origin pocket: original toy cells plus the 300 µm Save/Inspect windows that
# those e2e specs place at (130, 170) and (230, 150).
POCKET_X1 = 400
POCKET_Y1 = 340

TOY_BLOBS = (
    (16, 80, 70, 22, 200, 1),
    (32, 150, 160, 28, 240, 2),
    (48, 190, 100, 18, 160, 3),
)
# PanCK-only spheres near the 750 µm field centre, inside a 300 µm Inspect window
# opened by a click on the fitted map.
PANCK_SITES = (
    (24, 300, 500, 20, 220),
    (40, 400, 340, 24, 200),
    (52, 360, 460, 18, 180),
)

TINT = {"DAPI": "#2563eb", "PanCK": "#c026d3", "CD3": "#16a34a"}


def _in_pocket(x: float, y: float) -> bool:
    return x < POCKET_X1 and y < POCKET_Y1


def _paint_sphere(vol: np.ndarray, cz: int, cy: int, cx: int, radius: int, value: int) -> None:
    z, y, x = vol.shape
    z0, z1 = max(0, cz - radius), min(z, cz + radius + 1)
    y0, y1 = max(0, cy - radius), min(y, cy + radius + 1)
    x0, x1 = max(0, cx - radius), min(x, cx + radius + 1)
    zz, yy, xx = np.ogrid[z0:z1, y0:y1, x0:x1]
    mask = (zz - cz) ** 2 + (yy - cy) ** 2 + (xx - cx) ** 2 <= radius**2
    sl = vol[z0:z1, y0:y1, x0:x1]
    sl[mask] = np.maximum(sl[mask], value)


def build_arrays() -> tuple[np.ndarray, np.ndarray, list[dict]]:
    rng = np.random.default_rng(548)
    z, y, x = SHAPE_ZYX
    dapi = np.full((z, y, x), 10, dtype=np.uint8)
    panck = np.full((z, y, x), 12, dtype=np.uint8)
    cd3 = np.full((z, y, x), 8, dtype=np.uint8)
    labels = np.zeros((z, y, x), dtype=np.uint16)

    zz, yy, xx = np.ogrid[:z, :y, :x]
    for cz, cy, cx, radius, value, label_id in TOY_BLOBS:
        mask = (zz - cz) ** 2 + (yy - cy) ** 2 + (xx - cx) ** 2 <= radius**2
        dapi[mask] = value
        labels[mask] = label_id
    for cz, cy, cx, radius, value in PANCK_SITES:
        mask = (zz - cz) ** 2 + (yy - cy) ** 2 + (xx - cx) ** 2 <= radius**2
        panck[mask] = value

    # Tissue architecture outside the pocket. The field centre sits in the
    # epithelial nest so a default 300 µm Inspect window sees bright tissue.
    yy2, xx2 = np.mgrid[0:y, 0:x]
    field = (xx2 >= 24) & (xx2 < x - 24) & (yy2 >= 24) & (yy2 < y - 24)
    epithelium = field & (xx2 >= 300) & (xx2 < 530) & (yy2 >= 300) & (yy2 < 540)
    immune = field & (xx2 >= 560) & (yy2 >= 500)
    stroma = field & ~epithelium & ~immune
    tissue = epithelium | immune | stroma
    tissue[:POCKET_Y1, :POCKET_X1] = False
    epithelium[:POCKET_Y1, :POCKET_X1] = False
    immune[:POCKET_Y1, :POCKET_X1] = False
    stroma[:POCKET_Y1, :POCKET_X1] = False

    dapi[:, tissue] = np.maximum(dapi[:, tissue], 76)
    panck[:, epithelium] = np.maximum(panck[:, epithelium], 90)
    cd3[:, immune] = np.maximum(cd3[:, immune], 72)
    panck[:, stroma] = np.maximum(panck[:, stroma], 46)
    cd3[:, stroma] = np.maximum(cd3[:, stroma], 34)
    core = (xx2 - 376) ** 2 + (yy2 - 376) ** 2 <= 36**2
    dapi[:, core] = np.maximum(dapi[:, core], 220)
    panck[:, core & epithelium] = np.maximum(panck[:, core & epithelium], 70)

    cells: list[dict] = []
    next_id = 4
    spacing = 28
    for cy in range(40, 720, spacing):
        for cx in range(40, 720, spacing):
            if not tissue[cy, cx]:
                continue
            jx = int(cx + rng.integers(-4, 5))
            jy = int(cy + rng.integers(-4, 5))
            if not (8 <= jx < x - 8 and 8 <= jy < y - 8) or _in_pocket(jx, jy):
                continue
            if not tissue[jy, jx]:
                continue
            cz = int(rng.integers(14, 50))
            radius = int(rng.integers(6, 9))
            if epithelium[jy, jx]:
                cell_type, region = "type0", "epithelium"
                dapi_v, panck_v, cd3_v = 190, 200, 20
            elif immune[jy, jx]:
                cell_type, region = "type1", "immune"
                dapi_v, panck_v, cd3_v = 180, 24, 190
            else:
                cell_type, region = ("type0" if next_id % 2 == 0 else "type1"), "stroma"
                dapi_v, panck_v, cd3_v = 170, 40, 36
            _paint_sphere(dapi, cz, jy, jx, radius, dapi_v)
            _paint_sphere(panck, cz, jy, jx, max(4, radius - 1), panck_v)
            _paint_sphere(cd3, cz, jy, jx, max(4, radius - 1), cd3_v)
            _paint_sphere(labels, cz, jy, jx, radius, next_id)
            cells.append(
                {
                    "id": next_id,
                    "cx": float(jx),
                    "cy": float(jy),
                    "cz": float(cz),
                    "radius": float(radius),
                    "cell_type": cell_type,
                    "region": region,
                }
            )
            next_id += 1

    for cz, cy, cx, radius, value in PANCK_SITES:
        mask = (zz - cz) ** 2 + (yy - cy) ** 2 + (xx - cx) ** 2 <= radius**2
        dapi[mask] = 10
        panck[mask] = value
        cd3[mask] = 8
        labels[mask] = 0

    image = np.stack([dapi, panck, cd3], axis=0)
    return image, labels, cells


def _polygons_for_labels(labels: np.ndarray) -> gpd.GeoDataFrame:
    rows = []
    ids = np.unique(labels)
    ids = ids[ids > 0]
    for i in ids:
        zz, yy, xx = np.nonzero(labels == i)
        cz, cy, cx = zz.mean(), yy.mean() + 0.5, xx.mean() + 0.5
        radius = (np.ptp(xx) + 1) / 2
        for z_plane in np.unique(zz):
            r = np.sqrt(max(radius**2 - (z_plane - cz) ** 2, 0.25))
            t = np.linspace(0, 2 * np.pi, 24, endpoint=False)
            ring = np.c_[cx + r * np.cos(t), cy + r * np.sin(t)]
            rows.append({"cell_id": f"cell{int(i)}", "Z_um": float(z_plane) + 0.5, "geometry": Polygon(ring)})
    return gpd.GeoDataFrame(rows)


def write_store(dest: Path) -> sd.SpatialData:
    image, labels, dense_cells = build_arrays()
    ids = np.unique(labels)
    ids = ids[ids > 0]
    dense_by_id = {c["id"]: c for c in dense_cells}

    centroids = []
    cell_types = []
    tissues = []
    for i in ids:
        zz, yy, xx = np.nonzero(labels == i)
        centroids.append([xx.mean(), yy.mean(), zz.mean()])
        if int(i) in dense_by_id:
            cell_types.append(dense_by_id[int(i)]["cell_type"])
            tissues.append(dense_by_id[int(i)]["region"])
        else:
            cell_types.append(f"type{int(i) % 2}")
            tissues.append("pocket")

    n = len(ids)
    rng = np.random.default_rng(548)
    expr = np.zeros((n, len(GENES)), dtype=np.float32)
    for row, (ctype, tissue) in enumerate(zip(cell_types, tissues, strict=True)):
        if tissue == "epithelium" or ctype == "type0":
            expr[row] = (4.0 + rng.random(), 0.4 + rng.random() * 0.4, 0.3 + rng.random() * 0.3)
        elif tissue == "immune" or ctype == "type1":
            expr[row] = (0.3 + rng.random() * 0.3, 3.5 + rng.random(), 2.8 + rng.random())
        else:
            expr[row] = (1.0 + rng.random(), 1.0 + rng.random(), 1.0 + rng.random())

    obs = pd.DataFrame(
        {
            "cell_type": pd.Categorical(cell_types),
            "cell_id": ids.astype(int),
            "region": pd.Categorical(["cells"] * n),
            "tissue_region": pd.Categorical(tissues),
        },
        index=[f"cell{int(i)}" for i in ids],
    )
    table = ad.AnnData(expr, obs=obs, var=pd.DataFrame(index=list(GENES)))
    table.obsm["spatial"] = np.asarray(centroids, dtype=float)
    table.uns["spatial_units"] = "µm"

    tx_n = 2400
    tx_x = rng.uniform(30, 720, size=tx_n)
    tx_y = rng.uniform(30, 720, size=tx_n)
    pocket = (tx_x < POCKET_X1) & (tx_y < POCKET_Y1)
    tx_x = np.where(pocket, rng.uniform(410, 720, size=tx_n), tx_x)
    tx_y = np.where(pocket, rng.uniform(350, 720, size=tx_n), tx_y)
    tx_z = rng.uniform(4, 60, size=tx_n)
    tx_gene = rng.choice(np.array(GENES), size=tx_n)
    points = pd.DataFrame({"x": tx_x, "y": tx_y, "z": tx_z, "gene": tx_gene})

    sdata = sd.SpatialData(
        images={
            "mosaic": Image3DModel.parse(
                image,
                dims=("c", "z", "y", "x"),
                c_coords=pd.Index(list(CHANNELS)),
                transformations={"global": Identity()},
                scale_factors=[2, 2],
                chunks=(3, 64, 128, 128),
            )
        },
        labels={
            "cells": Labels3DModel.parse(
                labels.astype(np.uint32),
                dims=("z", "y", "x"),
                transformations={"global": Identity()},
                scale_factors=[2, 2],
            )
        },
        shapes={
            "cell_polygons": ShapesModel.parse(
                _polygons_for_labels(labels),
                transformations={"global": Identity()},
            )
        },
        points={
            "transcripts": PointsModel.parse(
                points,
                coordinates={"x": "x", "y": "y", "z": "z"},
                feature_key="gene",
            )
        },
        tables={"table": TableModel.parse(table, region="cells", region_key="region", instance_key="cell_id")},
    )
    if dest.exists():
        shutil.rmtree(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    sdata.write(dest)
    return sd.read_zarr(dest)


def _tint_channels(payload: dict) -> None:
    rows = payload.get("_image_channels") or []
    payload["_image_channels"] = [{**row, "color": TINT.get(row["name"], row.get("color"))} for row in rows]
    vol = payload.get("volume") or {}
    if vol.get("channels"):
        payload["volume"] = {
            **vol,
            "channels": [{**row, "color": TINT.get(row["name"], row.get("color"))} for row in vol["channels"]],
        }


def export() -> None:
    store = PUBLIC / STORE_NAME
    sdata = write_store(store)
    image_key = next(iter(sdata.images))
    contrast = image_contrast_limits(sdata.images[image_key])
    widget = LandmarksWidget(
        sdata,
        color="cell_type",
        genes=list(GENES),
        contrast_limits=contrast,
        channels=list(CHANNELS),
    )
    widget.set_render_mode("points")
    payload = {key: getattr(widget, key) for key in list(FIXTURE_SYNC_KEYS) + VOLUME_KEYS}
    payload["volume"] = dict(payload["volume"])
    _tint_channels(payload)
    OUT.write_text(json.dumps(payload, indent=2) + "\n")
    data_bytes = sum(f.stat().st_size for f in store.rglob("*") if f.is_file())
    json_bytes = OUT.stat().st_size
    print(
        f"wrote {store} and {OUT} "
        f"(zarr {data_bytes / 1e6:.3f} MB, json {json_bytes / 1e3:.1f} KB, "
        f"total {(data_bytes + json_bytes) / 1e6:.3f} MB)"
    )


if __name__ == "__main__":
    export()
