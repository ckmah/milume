# loading-indicators

Visible bootstrap and Inspect volume loading states (issue #90, #545).

**Specs:** `frontend/e2e/landmarks/landmarks-loading.spec.ts` (map),
`frontend/e2e/landmarks/landmarks-volume.spec.ts` (Inspect chip, volume error)

## Proof

- Map: `plot-bootstrap` shows `data-state="loading"` with delay hook, then unmounts when deck fits.
- Map error: `__landmarksPlotBootstrapHook.fail` leaves `data-state="error"` with a message.
- Inspect: no `cube-load-immersive` overlay and no `inspect-cross-load` bar. The header chip `inspect-status` reads `refining` with `Refining…` while a level loads, then `ready`.
- Volume error: `__volumeCubeLoadHook.abortImage` shows the error on the inspect status chip. A quiet error line may also sit on the cube. There is no progress bar.
