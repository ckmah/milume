# Unified 3D dev fixture

Development, CI, and the default PR Widget harness share one synthetic SpatialData store.

| Field | Value |
| --- | --- |
| Store | `frontend/dev/landmarks-volume/public/dev.sdata.zarr` |
| Harness JSON | `frontend/dev/landmarks-volume-fixture.json` |
| Extent | 750 × 750 × 64 µm |
| Voxel pitch | 1 µm |
| Coordinate units | micrometres (`spatial_units`, `_um_per_unit` = 1) |
| Pyramid | OME-Zarr `scale_factors=[2, 2]` |
| Image chunks | `(3, 64, 128, 128)` |
| Channels | `DAPI`, `PanCK`, `CD3` |
| Labels | `cells` |
| Shapes | `cell_polygons` (per-plane rings) |
| Points | `transcripts` (`KRT8`, `CD3E`, `PTPRC`) |
| Table | `cell_type`, `tissue_region`, gene columns `KRT8`, `CD3E`, `PTPRC` |
| Inspect window | 300 µm (40% of the XY span) |

The origin pocket keeps the three Inspect e2e cells. PanCK-only spheres sit near the field centre. Tissue outside the pocket fills the rest of the 750 µm field. The harness packs the `transcripts` points into the widget, and Inspect draws them in the 300 µm cube.

Regenerate:

```bash
cd frontend && npm run dev:fixture:volume
```

The optional `small/` Pyxa profile (`MILUME_VOLUME_PROFILE=small`) stays for weekly perf sweeps. The `issue122-2d` store stays for the Z=1 backdrop regression.
