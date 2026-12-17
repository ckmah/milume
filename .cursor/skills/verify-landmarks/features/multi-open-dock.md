# multi-open-dock

Neighborhoods, Landmarks, and Layers share one single-open accordion. The open body scrolls. The dock does not.

**Spec:** deleted with U5. The Layers tab is one single-open accordion.

## Sub-features

- Landmarks is open on first mount. Neighborhoods and Layers start closed
- Opening one section closes the others
- None open is allowed
- Minimise folds the bodies, then restores the same open section
- A harness remount starts with Landmarks open
- At a 550px shell every header stays inside the dock, above the minimap
- A long Landmarks list scrolls inside its body
- Wheel over that list does not change canvas zoom
- Fullscreen keeps the left dock above the minimap

## How to get to it (user POV)

Open the widget. The Layers tab shows Landmarks expanded. Click a header to open that section and close the others. Minimise, then show the panels again. The same section is open.

## Driving it with Playwright

```ts
await bootLandmarksHarness(page);
await expect(page.getByTestId("panel-section-landmarks").getByRole("button", { name: "Collapse Landmarks" })).toHaveCount(1);
```

Helpers: `bootLandmarksHarness`, `setModel`, `getZoom`.

**Proof**

- Each header's Collapse/Expand button matches the open set.
- After minimise and restore, Layers stays open when it was open before.
- At shell height 550, each header box sits inside the left dock, and the dock bottom is at or above the minimap.
- The Landmarks scrollport's `scrollHeight` exceeds `clientHeight`, the sections container does not scroll, and header `y` stays within 1px after the body scrolls.
- `getZoom` is unchanged after a wheel over the Landmarks body, and that body's `scrollTop` moves.
