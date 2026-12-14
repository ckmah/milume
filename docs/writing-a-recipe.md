# Writing a recipe

Contributor doc (not in the public docs nav). A recipe is a marimo notebook in the repo. The docs site shows one card for it and links out to molab. Nothing is exported to HTML for readers.

## What you ship

| Artifact | Role |
| --- | --- |
| `demos/recipes/<slug>.py` | Notebook. PEP 723 header pins `milume>=` to the release the recipe needs, plus the analysis packages it imports. |
| `demos/recipes/gallery.toml` | Card: `slug`, `title`, one-line `blurb`. |
| `website/content/assets/recipes/<slug>/light.png` and `dark.png` | Thumbnail of the notebook's default view, both themes. |
| `website/content/recipes/index.md` | Gallery page. Picture, title, blurb, molab link, Source link. Picture and title both open molab. |

molab URL, no query string and no `/wasm` suffix:

`https://molab.marimo.io/github/ckmah/milume/blob/main/demos/recipes/<slug>.py`

Source URL:

`https://github.com/ckmah/milume/blob/main/demos/recipes/<slug>.py`

`tests/test_recipe_gallery.py` fails if a notebook has no card, or a card has no notebook or thumbnails, or the page omits a link.

## Notebook

Follow `demos/recipes/squidpy_color.py`. Inline PEP 723 script metadata. Do not pin `marimo-studio`. Do not add a `[tool.marimo-studio]` block.

First hidden cell is the molab tip, in its own markdown cell (same text as `demos/landmarks.py`):

```markdown
> **molab:** Switch from **Preview** to **Run on Server** so this notebook runs properly. The widget needs a live kernel to download data and render; Preview alone will not run this notebook. After the server connects, click **Run all** (the ▶ button at the bottom right) to run the notebook.
```

2D recipes load the Xu 2026 ileum slice with `milume.datasets.ileum_merfish_xu2026()`. Do not call `sc.pp.normalize_total`.

## How a recipe lands

1. Build the notebook and open a branch molab link (`blob/<branch>/demos/recipes/<slug>.py`) to try it.
2. Add the card to `gallery.toml` and the gallery page. Capture thumbnails:

```bash
cd frontend && npm run build
node scripts/capture-recipe-gallery.mjs
```

3. CI runs each `demos/recipes/*.py` notebook headlessly on recipe pull requests and nightly (`scripts/run_recipe_notebooks.py`, from `.github/workflows/recipe-compute.yml`). A cell error fails the job. CI does not drive molab. A light check GETs each molab URL and expects 200.
4. Clarence runs the notebook on molab with **Run all** before it is treated as checked on the live site.

`scripts/lint_recipe_prose.py` still fails on digits in static `mo.md` prose. `scripts/verify_*.py` still re-run the science checks. Those stay in `website/scripts/assemble-pages.sh` and in `.github/workflows/science-verify.yml`.

Cards on the published gallery use `blob/main`, including while the recipe is still on a branch. `website/scripts/check_molab_links.py` rejects a pinned SHA.
