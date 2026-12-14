"""The recipes gallery lists one card per notebook, with thumbs and live links."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import recipe_gallery as gallery


def test_every_notebook_has_one_card_with_thumbs_and_links() -> None:
    cards = gallery.load_cards()
    notebooks = {path.stem for path in gallery.notebook_paths()}
    assert {card.slug for card in cards} == notebooks
    assert len(cards) == len(notebooks)

    page = gallery.GALLERY_PAGE.read_text(encoding="utf-8")
    for card in cards:
        assert card.title in page
        assert card.blurb in page
        assert card.molab_url in page
        assert card.source_url in page
        assert "?" not in card.molab_url
        assert "/wasm" not in card.molab_url
        assert "/blob/main/" in card.molab_url
        for theme in ("light", "dark"):
            thumb = card.thumb(theme)
            assert thumb.is_file(), thumb
            assert thumb.stat().st_size > 1000, thumb
            assert card.thumb_href(theme) in page
