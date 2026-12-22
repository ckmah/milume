# panel-peek

The single side panel collapses and comes back.

## Sub-features

- The rail button (`data-testid="shell-panel-toggle"`, named "Collapse left panel" or "Show left panel") toggles the panel
- **[** and **]** both toggle it once the widget has focus (click the canvas first)
- A collapsed panel has `data-collapsed="true"` on `[data-shell-panel]` and takes no width
- Collapse state is client-local, not a traitlet

## Driving it with Playwright

```ts
const panel = page.locator("[data-shell-panel]");
await page.getByTestId("shell-panel-toggle").click();
await expect(panel).toHaveAttribute("data-collapsed", "true");
await page.getByRole("button", { name: "Show left panel" }).click();
await expect(panel).toHaveAttribute("data-collapsed", "false");
```

See `frontend/e2e/landmarks/shell.spec.ts`.
