# headless-state-sync

Python `w.state` fields that used to live only in the chrome now sync both ways:
the panel tab (`_shell_tab`), the 2D camera (`_map_camera`), and the Inspect cube
preset, camera, mode, and gamma (`_inspect_preset`, `_inspect_camera`, `_inspect_mode`, `_inspect_gamma`).

**Spec:** `frontend/e2e/landmarks/landmarks-state-sync.spec.ts` — `"headless state sync"`.
The Inspect cube case needs `E2E_HARNESS=landmarks-volume`.

## Sub-features

- Setting `_shell_tab` selects that panel tab. Clicking a tab writes `_shell_tab`.
- Setting `_map_camera` moves the 2D view. Zooming the map writes `_map_camera`.
- Setting `_inspect_preset`, `_inspect_camera`, `_inspect_mode`, and `_inspect_gamma` updates the open cube. Choosing Top view writes `_inspect_preset` and `_inspect_camera`.

## How to get to it (user POV)

Open the widget. Switch Layers / Explore / Info / Inspect. Pan or zoom the map.
On a 3D SpatialData widget, open Inspect and change Top / Iso / Side, Additive / MIP, or gamma.

## Driving it with Playwright

```ts
await bootLandmarksHarness(page);
await setModel(page, { _shell_tab: "explore" });
await setModel(page, { _map_camera: { target: [x, y], zoom } });
```

**Proof**

- Explore tab `aria-selected` is true after `_shell_tab` is `explore`.
- `_shell_tab` becomes `info` after the Info tab click.
- Map zoom rises after a `_map_camera` zoom write, and `_map_camera.zoom` rises after `zoomBy`.
- Cube `data-image-mode` and `data-image-gamma` match the model writes. A `_inspect_camera` write moves cube pitch. Top view writes `_inspect_preset` `top` and a near-90 `_inspect_camera.rotation_x`.
