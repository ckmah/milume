---
name: milume
description: Notebook-native spatial omics widgets. Stock shadcn base-mira chrome.
---

# Design System: milume

This file is the one source for visual design, layout, motion and widget sizes. Other documents link here and do not restate it. Where this file and the code disagree, the code is right and this file has a bug.

| Topic | Source |
| ----- | ------ |
| Token values | [`src/styles/tokens.css`](src/styles/tokens.css) |
| Layout variables and data colours in CSS | [`src/widgets/landmarks/landmarks.css`](src/widgets/landmarks/landmarks.css) |
| Component style | [`components.json`](components.json) |
| Product scope, users, keyboard shortcuts | [`PRODUCT.md`](PRODUCT.md) |
| Vocabulary | [`../CONTEXT.md`](../CONTEXT.md) |

## Principles

- The data and the tools lead. A control that only tunes the picture stays off screen when the default is right for most datasets.
- Chrome is neutral. Saturated colour belongs to the data on the canvas.
- Prefer a stock component and its default look over custom paint.

## Components

shadcn `base-mira` on Base UI (`@base-ui/react`), Tailwind 4, Lucide icons. Components live in `src/components/ui`. Do not hand-roll a button, input or menu that exists there. `npm run check:chrome` caps raw form elements, and caps Tailwind padding classes under `chrome/`.

The retired "Tactical" skin (gold accent, corner brackets, uppercase monospace labels, square corners, veil and blur) must not come back.

## Colour and type

- Tokens are stock shadcn names. Each reads the host notebook variable first (`--marimo-*`, then `--jp-*`), then a widget fallback for light or dark.
- Tokens are scoped to `.milume-widget` and `[data-milume-portal]`, never `:root` or `body`.
- Font: `system-ui` stack. Numeric readouts use tabular numerals.
- Radius: `--radius` (0.35rem unless the host sets one).
- Active toolbar buttons are foreground-filled (`--foreground` fill, `--background` glyph).
- Focus uses the component's ring (`--ring`).

## Surfaces

Chrome has two kinds of surface, both solid `--popover` or `--card`: no blur, no see-through fill.

- **Attached** (rail, panel): flush against the widget and each other, square, divided by a 1px line of 10% `--foreground`. No gap between the rail and an open panel.
- **Floating** (map cards, top bar, minimap): the stock shadcn card edge, the same 1px line all round with `--radius` corners.

On the rail every button is 32px square with a 16px glyph. A menu arrow sits in the button's corner, so it does not shift the glyph.

## Type and rows

- The panel has one text size, `text-xs`. A title differs by weight, a secondary line by `--muted-foreground`. `npm run check:chrome` rejects new one-off sizes.
- Lists are stock rows. A name that may be long wraps to two lines, and its figure stays on one.
- A choice among pages or signals appears once: no tab strip that repeats the rail.

## Layout

The shell is a three-column grid (`chrome/shell.tsx`):

| Column | Width | Holds |
| ------ | ----- | ----- |
| Rail | 40px | Pointer and drawing tools, view controls, panel toggle |
| Panel | `--lm-dock-width` (17rem), collapsible | Tabs `Layers`, `Explore`, `Info`, `Inspect`, with the minimap in its footer |
| Plot | the rest | Canvas, zoom and full screen controls, depth rail, scale legend |

- Height is 550px by default, resizable from 400 to 1400px. Full screen fills the display.
- Width follows the notebook cell. In marimo that is 740px (compact), 1110px (medium) or the window (full).
- Below a 520px shell the panel is `min(17rem, 42cqw)`.
- Below 640px the widget adds `landmarks--narrow`, which hides or moves some plot controls.
- Size from the widget box (container queries), never the page.
- The `Layers` tab holds `Neighborhoods`, `Landmarks` and `Layers` in one accordion. One section is open at a time.
- `[` and `]` both toggle the panel.

Sizes to check when layout changes: widths 390, 520, 740, 1110 and 1440px; heights 400, 550, 610 (marimo's edit-mode output cap) and 800px; full screen; light and dark. Resize the widget in the dev harness to these sizes; launching marimo is not needed for layout.

Known gaps, measured 2026-12-22 and not decisions: the rail and panel take 313px at every width from 740px up, and below 640px the depth rail and minimap are hidden.

## Canvas

Landmark cyan, magenta, and lime (and amber, violet, and mint) are for annotations only. Categorical points use matplotlib tab pools sized to the category count (tab10, tab20, tab20+b, tab20+b+c) and avoid that neon triad. Multi-gene and embedding use additive magenta, lime, and azure on the first three channels. Continuous single-gene coloring defaults to warm cream (`#f3e6d4`) toward magenta (`#ff0099`). Points and bins share observation signals. Composition bins use majority cell-type colors from the point palette. Similarity scrubbing uses blue, then light, then magenta. Selections stay neutral greys (`#a3a3a3`, `#8a8a8a`, `#737373`, `#c4c4c4` in `SELECTION_COLORS`). Neighborhood wash is `#b3f2e8` in light. La Jolla anchors are `#191900` and `#fffecb`.

**Engine literals (not chrome).** These hex values are intentional data ramps, not chrome colours. They live in `helpers.ts`, engine tables, or static JS and may appear in CSS gradients:

- **Probe / similarity legend (Crameri lajolla):** `#191900`, `#372411`, `#67342a`, `#a64644`, `#d9604e`, `#e58751`, `#ecac54`, `#f7d971`, `#fffecb` (`SIMILARITY_LEGEND_CSS`).
- **Selection strokes (quiet):** `#a3a3a3`, `#8a8a8a`, `#737373`, `#c4c4c4`.
- **Multi-gene additive channels:** `#ff0099`, `#5cbf00`, `#0088cc` (`GENE_COLORS`).
- **Cube depth highlight neutral:** `#737373` (`cube-highlight.ts`).

### Plot ground

- With no image visible the plot follows `--background`.
- With an image layer visible and loaded the plot clears to `--lm-plot-bg-image` (`#000000`, both themes), so the image has no seam. Halos and chip fills keep `--lm-bg`.
- The canvas takes no drop shadow.

### Pseudospace

The Landmarks header has a sparkle. While it is off, the section lists landmarks as usual. While it is on, a bordered pseudospace frame (accent stroke, faint accent wash, caption when non-empty) holds the ordered landmarks; the empty drop target is inset horizontally only. Ungrouped landmarks sit below a subsection rule with no extra caption. Dragging a handle into the group appends that landmark. Dropping the handle on a grouped row inserts it there. Dragging a grouped row out of the group removes it. Arrow keys on a handle reorder the group. A landmark left outside the group does not color cells. With at least two landmarks in the group, cells take a diverging ramp from the first landmark to the last. Distance is straight-line (or perpendicular-to-segment) to each landmark geometry—not a kNN graph walk. The first landmark's value is 0, and its panel row and map badge both show 1. A cell outside the span has no value and renders the neutral gray. Outside means the nearest consecutive pair is the first pair and the cell's projection parameter on that pair is t < 0 (beyond landmark 0), or the pair is the last pair and t > 1 (beyond landmark n-1). t is 0 at the closest point on the earlier geometry and 1 at the closest point on the later one, so a line or polygon uses the same test as two points. A cell on an interior pair, including one beside an interior landmark and off the chain axis, keeps `pairIndex + d0/(d0+d1)`. The ramp, the neutral gray, and the badge ink are `PSEUDOSPACE_COLORS` in `milume/static/pseudospace-colors.js`. The ramp runs red `[165, 15, 21]`, orange `[252, 141, 89]`, white `[247, 247, 247]`, light blue `[107, 174, 214]`, then blue-purple `[84, 39, 136]`. A cell with no finite pair stays neutral gray, `[138, 138, 138]` on a dark page and `[92, 92, 92]` on a light page. The map badge is white ink on `[20, 20, 20, 220]`.

## Planned, not shipped

While a category legend is open, the composition donut becomes a 24px stacked bar above the legend (same slice order and colours, 1px gaps) with a one-line summary ("358,173 cells · 21 categories"). Keep the bar while at least 8 legend entries still fit; otherwise keep only the summary line.

## Motion

CSS animation and transitions only. Duration and easing variables are declared on `.landmarks` (`--duration-*`, `--ease-*`). `motion/react` is not a dependency. `check:chrome` rejects `.animate()` and animation libraries outside `src/components/ui`, so the e2e harness can switch motion off.

Reduced motion is one rule, in `src/styles/reduced-motion.css`: movement and size changes snap, opacity may fade for up to 80ms.

## Accessibility

WCAG 2.1 AA for chrome. Drawing, pan and zoom on the plot are pointer-first; say so in product copy and do not imply keyboard parity.

- Hit size is `--lm-hit-size`: 32px, or 44px on coarse pointers.
- Toolbars, tabs, switches, sliders, menus and pseudospace reorder handles work from the keyboard. The shortcut list is in `PRODUCT.md`.

## Unified view controls

In the unified view (`chrome/view-controls.tsx`), the top-right of the plot shows two controls at rest:

- The depth range. It opens a panel with the histogram and a horizontal range slider. Escape closes it. It shows at every width.
- The 2D/3D button, only when there is a volume to tilt into. Tilt follows zoom, so the button zooms between the flat and tilted spans in `view/camera.ts`.

Zoom in, Zoom out, Reset view and Full screen show while the pointer is over the widget or one of them has focus, and always on coarse pointers.

The flat map keeps the zoom card and the vertical depth rail.

## Pointer

A drag pans. A click selects. A drag on a landmark moves it, and on the selected landmark's points or edges edits them. Cells are picked with landmarks; there are no separate selection, move or node tools.

## Unified view panel and top bar

In the unified view the plot keeps the width.

- **Drawer.** The panel rests closed and slides over the plot from the rail. It has no tabs: the rail picks the page and a header names it, with a close button. The open page's rail button is tinted (`--accent`), never foreground-filled like an active tool. That button, the close button and Escape from the panel all close it. Entering Inspect opens it, and the Inspect tool reopens it. During Inspect the open panel takes its own column instead of sliding over the plot, and the minimap moves to its foot, so neither covers the cube.
- **Rail.** One pointer, then Inspect, Probe and the landmark menu; a divider; then the display switches (rulers, points/raster).
- **Volume status.** A small card at the top centre says `Loading volume…`, or what failed. Nothing shows when all is well.
- **Volume look.** The Image layer adds `Gamma` and `Max intensity`; its opacity and contrast drive the volume too.
- **Scale legend.** A floating card at the bottom right, in the flat map and in 3D: an X, Y and Z arm from one corner, each the same round length as the view projects it, with that length under them. An arm too short to read, as Z is from above, is hidden. It is the only scale bar.
- **Cuts.** The depth chip opens one range each for `Z`, `X` and `Y`: the range in µm over a histogram of cells that is also a two-thumb slider. Dragging between the thumbs slides the range, and it stops at an end without narrowing. A dragged thumb stops 5 µm short of the other one and never moves it. `Focused` shrinks all three to a cube half as wide as the view, on the view's centre; `All` opens them again. The ranges slice image, cells and shapes; the `Centroid` switch shows or hides whole cells by their centre instead.
- **View angle.** In 3D the top-right card adds `Top`, `Iso` and `Side`; Shift-drag spins and pitches. Zooming out eases back to north-up and flat, and `Reset view` clears the angle. The scale legend follows the angle.
- **Layers page.** `Neighborhoods`, `Landmarks` and `Display` (`Display` is the docked panel's `Layers` section). Each opens on its own, stacked from the top in one scrolling list, without animation.
- **Cells page.** A `Color by` select, then what it colors. For categories this is one list, legend and summary together: swatch, name and share, with the cell count on hover, under a count line and a stacked bar of the first seven. With a selection the counts are the selected cells'.
- **Overview.** The minimap sits on the plot, bottom left. The drawer covers it.
- **Top bar.** One row, centred at the top of the plot. It shows the active tool's options (area shapes, landmark kinds, the Probe radius) and otherwise names the selected object, with its measurement, ahead of its options (`chrome/tool-bar.tsx`, `chrome/object-summary.tsx`, `chrome/selection-toolbar.tsx`). With neither, there is no bar. On a narrow plot it drops below the depth control.

The flat map keeps the docked panel and the toolbar on the rail.

## Inspect (to be removed)

The separate Inspect 3D view will be replaced by the unified view, where the map tilts into the volume as you zoom. The unified view currently runs only in the volume dev harness (`unifiedView` in `LandmarksView.tsx`), so Inspect still ships. Do not extend Inspect or design new chrome around it. The rules below describe what ships until it is removed.

- Inspect cube. The cube tilts in place over the placed square. `role="dialog"` "Cube" fills the plot area (`z-index` 21) on a transparent canvas and has no chrome of its own. The start frame is top-down and matches the square. Pitch, orbit, target, and zoom then ease together into the settled Iso pose (pitch 35, orbit 45). The 2D map fades from 1 to 0 as the cube opens and stays at 0 while it is open. Save, Exit, and view options live on the Inspect tab. Corners match `.landmarks__body` (0 radius, including fullscreen). The rail, panel, minimap, and depth rail stay in place. At rest the cube shows no wireframe, no coloured axes, and no tick labels; the corner XYZ triad stays. The core is full opacity and a wide fade tracks the viewport edges. Hovering a face fades in a plate and a grab cursor. An active slice cuts hard; the fade tracks the viewport edges. A slice at rest shows only the intersection outline. Hover or drag fades in a feathered rectangular ruler plane. A category or Selection can still be focused from Layers to colour the cube, and a saved window reopened from its row. Esc and Exit Inspect reverse the tilt, then fade the map back in. Under `prefers-reduced-motion` the tilt jumps to the end frame.

- The Inspect tab (`chrome/inspect-tab.tsx`) holds all Inspect controls. There is no Inspect pill or bottom bar.
- Armed Inspect shows only the placement square. Inspect never draws cell points; transcript molecules draw when the store has them.
