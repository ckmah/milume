"""Preview slot isolation, docs URL rewrite, and sticky comment links."""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLISH = ROOT / "tools" / "pages" / "publish_gh_pages.sh"
PREVIEW_DOCS = ROOT / "tools" / "pages" / "preview_docs.py"
COMMENT_PATH = ROOT / "tools" / "pages" / "pr_preview_comment.py"

PRODUCTION = "https://ckmah.github.io/milume/docs/install/"
PREVIEW = "https://ckmah.github.io/milume/pr/9/docs/docs/install/"
MOLAB = "https://molab.marimo.io/github/ckmah/milume/blob/main/demos/landmarks.py"
PAGE = f"""<!DOCTYPE html>
<html>
<head>
<title>Milume</title>
</head>
<body>
<a href="docs/">relative docs</a>
<a href="./assets/app.css">css</a>
<a href="{PRODUCTION}">install</a>
<a href="{MOLAB}">molab</a>
<a href="/milume/docs/">root</a>
</body>
</html>
"""


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


comment = _load("pr_preview_comment", COMMENT_PATH)


def _offline_env(tmp_path: Path) -> dict[str, str]:
    bindir = tmp_path / "bin"
    bindir.mkdir()
    for name in ("git", "gh"):
        program = bindir / name
        program.write_text(f"#!/bin/sh\necho '{name} called: $*' >&2\nexit 99\n")
        program.chmod(0o755)
    env = os.environ.copy()
    env["PATH"] = f"{bindir}{os.pathsep}{env.get('PATH', '')}"
    env["GITHUB_REPOSITORY"] = "ckmah/milume"
    return env


def _source(env: dict[str, str], body: str) -> subprocess.CompletedProcess[str]:
    script = f"set -euo pipefail\nsource \"{PUBLISH}\"\n{body}"
    return subprocess.run(
        ["bash", "-c", script],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )


def _preview_docs(dest: Path, repo: str, pr: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(PREVIEW_DOCS), str(dest), repo, pr],
        capture_output=True,
        text=True,
        check=False,
    )


def _tree(work: Path) -> None:
    (work / "pr" / "4" / "design-system").mkdir(parents=True)
    (work / "pr" / "4" / "docs").mkdir()
    (work / "dashboard").mkdir()
    (work / "pr" / "4" / "index.html").write_text("harness\n")
    (work / "pr" / "4" / "design-system" / "index.html").write_text("design\n")
    (work / "pr" / "4" / "docs" / "index.html").write_text("old-docs\n")
    (work / "dashboard" / "keep.html").write_text("keep\n")
    (work / "index.html").write_text("root\n")


def _harness_src(path: Path) -> None:
    (path / "design-system").mkdir(parents=True)
    (path / "docs").mkdir()
    (path / "index.html").write_text("new-harness\n")
    (path / "design-system" / "index.html").write_text("design\n")
    (path / "docs" / "index.html").write_text("clobber\n")


def _docs_src(path: Path) -> None:
    path.mkdir()
    (path / "index.html").write_text(
        "<!DOCTYPE html><html><head><title>Docs</title></head><body>new-docs</body></html>\n"
    )


def test_comment_links_merge_by_slot(monkeypatch):
    monkeypatch.setenv("GITHUB_REPOSITORY", "ckmah/milume")
    base = "https://ckmah.github.io/milume/pr/9/"
    harness = comment.body_for("9", "sha-harness")
    assert f"[Widget harness]({base})" in harness
    assert f"[Design system]({base}design-system/)" in harness
    assert "[Docs](" not in harness
    assert "sha-harness" in harness
    assert harness.index("[Widget harness](") < harness.index("[Design system](")
    assert "## Preview" in harness

    merged = comment.body_for("9", "sha-docs", docs=True, previous=harness)
    assert f"[Widget harness]({base})" in merged
    assert f"[Design system]({base}design-system/)" in merged
    assert f"[Docs]({base}docs/)" in merged
    assert "sha-docs" in merged
    assert "sha-harness" not in merged
    assert (
        merged.index("[Widget harness](")
        < merged.index("[Design system](")
        < merged.index("[Docs](")
    )

    narrowed = comment.body_for("9", "sha-widget", widget_only=True, previous=merged)
    assert f"[Widget harness]({base})" in narrowed
    assert "[Design system](" not in narrowed
    assert f"[Docs]({base}docs/)" in narrowed

    removed = comment.body_for("9", "sha-gone", removed=True, previous=merged)
    assert "[Widget harness](" not in removed
    assert "[Design system](" not in removed
    assert "[Docs](" not in removed
    assert "The preview for `sha-gone` was removed. `/pr/9/` is no longer published." in removed
    assert "## Preview" in removed
    assert "## Harness preview" not in removed
    assert "## Harness preview" not in harness

    docs_only = comment.body_for("9", "sha-docs-only", docs=True, previous="")
    assert f"[Docs]({base}docs/)" in docs_only
    assert "[Widget harness](" not in docs_only
    assert "[Design system](" not in docs_only


def test_preview_docs_rewrites_production_urls_once(tmp_path: Path):
    dest = tmp_path / "site"
    (dest / "assets").mkdir(parents=True)
    (dest / "index.html").write_text(PAGE)
    png = b"\x89PNG\r\n\x1a\n" + PRODUCTION.encode() + b"padding"
    (dest / "assets" / "pixel.png").write_bytes(png)

    first = _preview_docs(dest, "ckmah/milume", "9")
    assert first.returncode == 0, first.stderr
    text = (dest / "index.html").read_text()
    assert 'href="docs/"' in text
    assert 'href="./assets/app.css"' in text
    assert PRODUCTION not in text
    assert PREVIEW in text
    assert MOLAB in text
    assert 'href="/milume/docs/"' not in text
    assert 'href="/milume/pr/9/docs/docs/"' in text
    assert "pr/9/docs/pr/9/docs" not in text
    assert text.count('name="robots"') == 1
    assert '<meta name="robots" content="noindex, nofollow">' in text
    assert text.index("<head>") < text.index('name="robots"')
    assert (dest / "assets" / "pixel.png").read_bytes() == png

    second = _preview_docs(dest, "ckmah/milume", "9")
    assert second.returncode == 0, second.stderr
    again = (dest / "index.html").read_text()
    assert again == text
    assert "pr/9/docs/pr/9/docs" not in again
    assert again.count('name="robots"') == 1
    assert (dest / "assets" / "pixel.png").read_bytes() == png


def test_preview_docs_rejects_bad_pr_and_repo(tmp_path: Path):
    dest = tmp_path / "site"
    dest.mkdir()
    original = "<head></head>\n"
    (dest / "index.html").write_text(original)

    bad_pr = _preview_docs(dest, "ckmah/milume", "nope")
    assert bad_pr.returncode != 0
    assert "bad PR number" in bad_pr.stderr
    assert (dest / "index.html").read_text() == original

    bad_repo = _preview_docs(dest, "ckmah", "9")
    assert bad_repo.returncode != 0
    assert "owner/name" in bad_repo.stderr
    assert (dest / "index.html").read_text() == original


def test_preview_slots_are_isolated(tmp_path: Path):
    env = _offline_env(tmp_path)
    work = tmp_path / "branch"
    harness = tmp_path / "harness"
    docs = tmp_path / "docs-site"
    _tree(work)
    _harness_src(harness)
    _docs_src(docs)

    published = _source(
        env,
        f'MODE=preview\napply_changes "{work}" 4 "{harness}"\n'
        f'test "$(message_for 4)" = "chore(pages): preview pr 4"\n'
        f'test "$(message_for 4 docs)" = "chore(pages): preview pr 4 docs"\n',
    )
    assert published.returncode == 0, published.stderr
    assert "git called" not in published.stderr
    assert "gh called" not in published.stderr
    assert (work / "pr" / "4" / "docs" / "index.html").read_text() == "old-docs\n"
    assert (work / "pr" / "4" / "index.html").read_text() == "new-harness\n"
    assert (work / "dashboard" / "keep.html").read_text() == "keep\n"
    assert (work / "index.html").read_text() == "root\n"

    docs_publish = _source(env, f'MODE=preview\napply_changes "{work}" 4 "{docs}" docs\n')
    assert docs_publish.returncode == 0, docs_publish.stderr
    assert "git called" not in docs_publish.stderr
    assert (work / "pr" / "4" / "index.html").read_text() == "new-harness\n"
    assert (work / "pr" / "4" / "design-system" / "index.html").read_text() == "design\n"
    docs_index = (work / "pr" / "4" / "docs" / "index.html").read_text()
    assert "old-docs" not in docs_index
    assert "new-docs" in docs_index
    assert "noindex" in docs_index
    assert (work / "dashboard" / "keep.html").read_text() == "keep\n"
    assert (work / "index.html").read_text() == "root\n"


def test_unknown_preview_slot_fails(tmp_path: Path):
    env = _offline_env(tmp_path)
    work = tmp_path / "branch"
    harness = tmp_path / "harness"
    _tree(work)
    _harness_src(harness)
    failed = _source(env, f'MODE=preview\napply_changes "{work}" 4 "{harness}" nope\n')
    assert failed.returncode != 0
    assert "unknown" in failed.stderr
    assert "git called" not in failed.stderr
    assert (work / "pr" / "4" / "index.html").read_text() == "harness\n"
    assert (work / "pr" / "4" / "docs" / "index.html").read_text() == "old-docs\n"
