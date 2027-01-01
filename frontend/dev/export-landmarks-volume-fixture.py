#!/usr/bin/env python3
"""Export the landmarks-volume harness: SpatialData on disk plus widget fixture JSON.

Profiles:

- ``xsmall``: Hugging Face ``Stellaromics/demo`` ``xsmall/`` Pyxa slice (~5 MB mosaic).
- ``small``: Hugging Face ``Stellaromics/demo`` ``small/`` Pyxa slice (~200 MB mosaic).

The unified synthetic store is ``export-unified-dev-fixture.py``.

Each profile writes ``landmarks-volume/public/<profile>.sdata.zarr`` and a matching
``landmarks-volume-fixture[.xsmall].json``. Vite serves zarr from the public dir and
exports comm-relative ``volume`` URLs (``images/.../``); the harness mock serves
them via ``volume_get`` over the same-origin zarr tree under ``public/``.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from milume import LandmarksWidget
from milume.fixture_export import FIXTURE_SYNC_KEYS, widget_fixture_snapshot  # noqa: E402
from milume.volume_source import image_contrast_limits  # noqa: E402

DEV = Path(__file__).resolve().parent
PUBLIC = DEV / "landmarks-volume" / "public"

FIXTURE_KEYS = list(FIXTURE_SYNC_KEYS)

VOLUME_KEYS = ["volume", "volume_cell_rows", "volume_cut", "inspect_size_um"]


def _repair_with_linework_fallback() -> None:
    """GEOS 3.13's ``make_valid(method="structure")`` raises a TopologyException on some
    scaled Pyxa polygons in ``small`` instead of repairing them. Retry those one by one
    with the ``linework`` method; polygons the reader can repair are unchanged."""
    import numpy as np
    import shapely
    from spatialdata_io.readers import pyxa as pyxa_reader

    structure = pyxa_reader._make_polygonal_valid

    def repair(geometries: np.ndarray) -> np.ndarray:
        try:
            return structure(geometries)
        except shapely.errors.GEOSException:
            out = geometries.copy()
            for i in np.flatnonzero(~shapely.is_valid(out)):
                try:
                    out[i : i + 1] = structure(out[i : i + 1])
                except shapely.errors.GEOSException:
                    out[i] = pyxa_reader._polygonal_part(shapely.make_valid(out[i], method="linework"))
            return out

    pyxa_reader._make_polygonal_valid = repair


def _write_store_pyxa(store: Path, hf_profile: str):
    import spatialdata as sd
    from huggingface_hub import snapshot_download
    from spatialdata_io.experimental import pyxa

    _repair_with_linework_fallback()

    if store.exists():
        shutil.rmtree(store)
    store.parent.mkdir(parents=True, exist_ok=True)
    data_dir = (
        Path(
            snapshot_download(
                "Stellaromics/demo",
                repo_type="dataset",
                allow_patterns=f"{hf_profile}/*",
                ignore_patterns="*cell_assigned_gene*",
            )
        )
        / hf_profile
    )
    pyxa_sdata = pyxa(
        data_dir,
        cell_assigned_gene=False,
        segmentation_geometries=True,
    )
    pyxa_sdata.write(store)
    return sd.read_zarr(store)


def export_profile(profile: str, *, if_present: bool = False) -> None:
    if profile not in ("xsmall", "small"):
        raise SystemExit(f"unknown profile {profile!r} (expected xsmall or small)")
    store_name = f"{profile}.sdata.zarr"
    out = DEV / f"landmarks-volume-fixture.{profile}.json"
    store = PUBLIC / store_name
    if if_present and (store / "zarr.json").is_file() and out.is_file():
        print(f"skip {profile}: {store} and {out} already present")
        return
    sdata = _write_store_pyxa(store, profile)
    image_key = next(iter(sdata.images))
    contrast = image_contrast_limits(sdata.images[image_key])
    adata = sdata.tables[next(iter(sdata.tables.keys()))]
    obs = adata.obs
    color_key = next((k for k in ("ROI", "region", "cluster") if k in obs.columns), None)
    widget = LandmarksWidget(sdata, color=color_key, contrast_limits=contrast)

    widget.set_render_mode("points")
    payload = {key: getattr(widget, key) for key in FIXTURE_KEYS + VOLUME_KEYS}
    payload["volume"] = dict(payload["volume"])
    out.write_text(json.dumps(payload, indent=2) + "\n")
    print(f"wrote {PUBLIC / store_name} and {out} ({out.stat().st_size / 1e3:.1f} KB)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--profile",
        choices=("xsmall", "small"),
        default="xsmall",
        help="xsmall/small: HF Stellaromics/demo (requires --group demo)",
    )
    parser.add_argument(
        "--if-present",
        action="store_true",
        help="skip pyxa export when zarr + fixture JSON already exist (after prefetch)",
    )
    args = parser.parse_args()
    export_profile(args.profile, if_present=args.if_present)


if __name__ == "__main__":
    main()
