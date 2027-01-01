---
name: base-ui
description: >-
  Widget chrome on Base UI (@base-ui/react), shadcn components generated for
  Base UI, Tailwind 4, and Motion. Use when adding or changing landmarks
  chrome, generating a shadcn component, portaling into the widget shadow
  root, animating a popup or panel, or mapping frontend/src/components/ui
  to Base UI parts.
---

# Base UI widget chrome

Widget chrome uses `@base-ui/react`, shadcn components generated for Base UI, and Tailwind 4. Design, layout and motion rules are in [`frontend/DESIGN.md`](../../../frontend/DESIGN.md).

Read the matching page from [https://base-ui.com/llms.txt](https://base-ui.com/llms.txt) before you invent a prop. Handbook pages worth fetching first are quick start, composition, styling, animation, and accessibility. The package name is `@base-ui/react`. The old name `@base-ui-components/react` is retired.

`frontend/package.json` already depends on `@base-ui/react` (`^1.7.0`) and `tailwindcss` (`^4`). Install from `frontend/` with `npm i @base-ui/react` only when the dependency is missing. Import a part from `@base-ui/react/<name>`, for example `@base-ui/react/popover`.

## Generate from the catalog

Search the shadcn catalog before you write a component. From `frontend/`:

```bash
npx shadcn@latest info --json
npx shadcn@latest search @shadcn -q "<name>"
npx shadcn@latest docs <name>
```

Add a component only when `info` reports `"base": "base"`.

```bash
npx shadcn@latest add <name>
```

`components.json` has `"style": "base-mira"`, so `add` writes Base UI files. Leave that value unchanged.

The `shadcn` skill under `.cursor/skills/shadcn/` is vendored through `skills-lock.json`. Do not edit it in place.

A custom component is allowed only when the catalog has no part that fits. Name the gap and the reason in the PR. The map below records the gaps known today.

## MCP

`.cursor/mcp.json` starts the official server:

```json
{
  "mcpServers": {
    "shadcn": {
      "command": "npx",
      "args": ["shadcn@latest", "mcp"]
    }
  }
}
```

That block is what `npx shadcn@latest mcp init --client cursor` writes, and it matches [the shadcn MCP docs](https://ui.shadcn.com/docs/mcp). The server searches registries listed in `components.json`. It does not take a Base UI flag. The same `style` field that `info` reads decides which library a search or install returns. `shadcn mcp init` also writes a root `package.json` that depends on `shadcn`. This repo does not keep that file. `npx shadcn@latest mcp` is enough.

## Composition

Compose with the `render` prop. The element you pass must forward `ref` and spread the rest of the props onto its DOM node.

```tsx
<Popover.Trigger render={<Button />}>Open</Popover.Trigger>
```

Nest `render` when one part wraps another. When `render` is not a `<button>`, set `nativeButton={false}`.

A `render` function is for state-dependent children or a hot path:

```tsx
<Switch.Thumb
  render={(props, state) => (
    <span {...props}>{state.checked ? "On" : "Off"}</span>
  )}
/>
```

`className` and `style` may be functions of that same state. State also arrives as data attributes. Style those.

## Portal and theme

Popups mount through `Portal`. Pass `container` or the popup escapes the widget shadow root and loses the widget tokens. `container` accepts `HTMLElement | ShadowRoot | React.RefObject | null`.

```tsx
const [wrapRef, portalEl] = useWidgetPortalContainer();

return (
  <div ref={wrapRef}>
    <Popover.Root>
      <Popover.Trigger>Open</Popover.Trigger>
      <Popover.Portal container={portalEl}>
        <Popover.Positioner>
          <Popover.Popup>{children}</Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  </div>
);
```

`useWidgetPortalContainer` lives in `frontend/src/widgets/landmarks/chrome/use-widget-portal.ts`. It creates one `[data-milume-portal]` host. The host is inside the widget `ShadowRoot` when the widget has one, and on `document.body` otherwise. The hook copies these classes from `.milume-widget` onto the host: `dark`, `landmarks--light`, `landmarks--dark`, `landmarks--image`.

Put theme variables on `.milume-widget` and on `[data-milume-portal]`. Portaled nodes are not descendants of `.milume-widget`, so a variable set only on the widget does not reach them. `frontend/src/widgets/landmarks/landmarks.css` already sets the float tokens on `[data-milume-portal]`. Add new portaled tokens in that same block.

## Animation

Default to CSS transitions on Base UI's data attributes.

- `data-starting-style` is the style the transition starts from.
- `data-ending-style` is the style the transition ends at.
- `data-open` and `data-closed` drive CSS animations. Prefer transitions. A transition can reverse if the user closes a popup while it is still opening.

```css
.Popup {
  transform-origin: var(--transform-origin);
  height: var(--popup-height, auto);
  transition: transform 150ms, opacity 150ms;
}

.Popup[data-starting-style],
.Popup[data-ending-style] {
  opacity: 0;
  transform: scale(0.98);
}

@media (prefers-reduced-motion: reduce) {
  .Popup {
    transition: none;
  }
}
```

Panel height is a variable on the panel, transitioned to `0` while the starting or ending attribute is present.

- Collapsible panel: `--collapsible-panel-height` and `--collapsible-panel-width`.
- Accordion panel: `--accordion-panel-height`.

Positioned popups also expose `--transform-origin`, `--popup-width`, `--popup-height`, `--available-width`, `--available-height`, `--anchor-width`, and `--anchor-height`.

`motion/react` is not a dependency of this repo. Use CSS.

## Accessibility

Base UI sets roles, ARIA, keyboard interaction, and focus moves. You still have to show focus. Style `:focus-visible`. Give each custom control an accessible name (`aria-label` or `aria-labelledby`). Use `Field` to wire a label to its control. A dialog needs a title.

## Component map

Lookup from `frontend/src/components/ui/*` to the Base UI part. shadcn file names stay unless the catalog renames them. Confirm a name with `npx shadcn@latest docs <name>` after `base` is `base`.

| File | Base UI part | Gap |
| --- | --- | --- |
| `badge.tsx` | none. shadcn `badge` is a styled span | |
| `button.tsx` | `Button` | |
| `card.tsx` | none. shadcn `card` is markup | |
| `collapsible.tsx` | `Collapsible` | |
| `combobox.tsx` | `Combobox` | |
| `dropdown-menu.tsx` | `Menu` | |
| `field.tsx` | `Field`, `Fieldset`, `Form` | |
| `hover-card.tsx` | `Preview Card` | |
| `input.tsx` | `Input` | |
| `input-group.tsx` | shadcn `input-group` over `Input` | |
| `item.tsx` | none. shadcn `item` | On Base UI the trigger uses `render`. |
| `label.tsx` | `Field` label | The Base UI component list has no standalone Label. shadcn still ships `label`. |
| `radio-group.tsx` | `Radio Group` | |
| `separator.tsx` | `Separator` | |
| `slider.tsx` | `Slider` | `Slider.Value` prints the number. |
| `switch.tsx` | `Switch` | |
| `tabs.tsx` | `Tabs` | |
| `textarea.tsx` | shadcn `textarea` | The Base UI component list has `Input` and no Textarea. |
| `toggle.tsx` | `Toggle` | |
| `toggle-group.tsx` | `Toggle Group` | `multiple` is a boolean. `value` is an array. See the shadcn base-vs-radix note. |
| `tooltip.tsx` | `Tooltip` | |

Toolbars under `frontend/src/widgets/landmarks/chrome/` are not in this folder. Base UI `Toolbar` is the catalog part for that family.
