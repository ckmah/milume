# layers-controls

Cells visibility, micrometre diameter, and image sliders.

**Spec:** `frontend/e2e/landmarks/landmarks-layers-473.spec.ts` — `"layers panel shows cells switch, stock sliders, and image contrast"`

## Sub-features

- Cells ON shows a diameter readout in µm and an opacity slider
- Cells OFF disables the size slider without changing the readout text after it is turned back on
- An expanded Image row shows opacity and contrast-range sliders

## How to get to it (user POV)

Open the Layers tab, then the Layers section. The Cells row is expanded. With `_um_per_unit` set, Diameter reads in µm. Switch Cells off and the size slider disables. Switch it on and the same diameter comes back. Expand Image for that layer's opacity and contrast.

## Driving it with Playwright

```ts
await bootLandmarksHarness(page);
await setModel(page, { point_size: 4, _um_per_unit: 1, _cells_visible: true });
```

**Proof**

- `layer-toggle-cells` is checked, then unchecked, then checked again.
- Readout text is `8.0 µm` while `point_size` is 4 and `_um_per_unit` is 1.
- After OFF, the size slider is disabled. After ON, the readout is `8.0 µm` again.
- Image opacity and `DAPI contrast` are visible.
