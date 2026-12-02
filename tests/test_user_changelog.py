"""The user changelog page lists every version that CHANGELOG.md and the package know about."""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHANGELOG = ROOT / "CHANGELOG.md"
PAGE = ROOT / "website" / "content" / "reference" / "changelog.md"
INIT = ROOT / "milume" / "__init__.py"

_VERSION_HEADING = re.compile(r"^## (\d+\.\d+\.\d+)\b(.*)$", re.MULTILINE)
_UNRELEASED_HEADING = re.compile(r"^## Unreleased\b", re.MULTILINE)


def _changelog_versions() -> set[str]:
    return {version for version, _ in _VERSION_HEADING.findall(CHANGELOG.read_text(encoding="utf-8"))}


def _page_versions() -> set[str]:
    return {version for version, _ in _VERSION_HEADING.findall(PAGE.read_text(encoding="utf-8"))}


def test_every_released_version_has_a_page_heading():
    missing = sorted(_changelog_versions() - _page_versions())
    assert not missing, (
        f"website/content/reference/changelog.md has no '## X.Y.Z' heading for {missing}. "
        "Add a user-facing section for each release (see docs/publishing.md)."
    )


def _package_version() -> str:
    # Read the source, not `import milume`: the import needs the built widget bundle.
    match = re.search(r'^__version__ = "([^"]+)"', INIT.read_text(encoding="utf-8"), re.MULTILINE)
    assert match, "milume/__init__.py has no __version__"
    return match.group(1)


def test_package_version_has_a_page_heading():
    version = _package_version()
    assert version in _page_versions(), (
        f"website/content/reference/changelog.md has no '## {version}' heading for "
        "milume.__version__. Release prep updates the user changelog (see docs/publishing.md)."
    )


def test_changelogs_have_no_unreleased_section():
    for path in (CHANGELOG, PAGE):
        text = path.read_text(encoding="utf-8")
        rel = path.relative_to(ROOT)
        assert "(unreleased)" not in text.lower(), f"{rel} contains '(unreleased)'"
        assert _UNRELEASED_HEADING.search(text) is None, f"{rel} has a '## Unreleased' heading"


def test_page_is_newest_first():
    versions = [version for version, _ in _VERSION_HEADING.findall(PAGE.read_text(encoding="utf-8"))]
    as_tuples = [tuple(int(part) for part in version.split(".")) for version in versions]
    assert as_tuples == sorted(as_tuples, reverse=True), versions
