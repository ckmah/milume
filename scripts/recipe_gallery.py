"""Recipe gallery registry.

One card per marimo notebook. ``demos/recipes/gallery.toml`` holds the slug,
title, and blurb. molab and Source URLs and thumbnail paths are derived from
the slug so a card cannot point at a different notebook than its picture.
"""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GALLERY_FILE = ROOT / "demos" / "recipes" / "gallery.toml"
RECIPES_DIR = ROOT / "demos" / "recipes"
GALLERY_PAGE = ROOT / "website" / "content" / "recipes" / "index.md"
THUMBS = ROOT / "website" / "content" / "assets" / "recipes"

MOLAB = "https://molab.marimo.io/github/ckmah/milume/blob/main/demos/recipes/{slug}.py"
SOURCE = "https://github.com/ckmah/milume/blob/main/demos/recipes/{slug}.py"


@dataclass(frozen=True)
class RecipeCard:
    slug: str
    title: str
    blurb: str

    @property
    def molab_url(self) -> str:
        return MOLAB.format(slug=self.slug)

    @property
    def source_url(self) -> str:
        return SOURCE.format(slug=self.slug)

    def thumb(self, theme: str) -> Path:
        if theme not in {"light", "dark"}:
            raise ValueError(theme)
        return THUMBS / self.slug / f"{theme}.png"

    def thumb_href(self, theme: str) -> str:
        return f"../assets/recipes/{self.slug}/{theme}.png"


def load_cards(path: Path = GALLERY_FILE) -> list[RecipeCard]:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    rows = data.get("recipe", [])
    if not isinstance(rows, list):
        raise SystemExit(f"{path}: [[recipe]] entries must be a list")
    cards: list[RecipeCard] = []
    seen: set[str] = set()
    for row in rows:
        slug = str(row["slug"])
        if slug in seen:
            raise SystemExit(f"{path}: duplicate slug {slug}")
        seen.add(slug)
        cards.append(
            RecipeCard(slug=slug, title=str(row["title"]), blurb=str(row["blurb"]))
        )
    return cards


def notebook_paths(recipes_dir: Path = RECIPES_DIR) -> list[Path]:
    """Marimo notebooks directly under demos/recipes (not helpers)."""
    found: list[Path] = []
    for path in sorted(recipes_dir.glob("*.py")):
        text = path.read_text(encoding="utf-8")
        if "app = marimo.App" in text:
            found.append(path)
    return found
