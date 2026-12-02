#!/usr/bin/env python3
"""Rewrite an assembled docs tree so it serves under a PR preview path."""

from __future__ import annotations

import re
import sys
from pathlib import Path

TEXT_SUFFIXES = {
    ".html",
    ".css",
    ".js",
    ".mjs",
    ".json",
    ".xml",
    ".txt",
    ".md",
    ".svg",
    ".webmanifest",
}
_HEAD = re.compile(r"<head\b[^>]*>", re.IGNORECASE)
_ROBOTS = '<meta name="robots" content="noindex, nofollow">'
_SENTINEL = "\ue000"


def rewrite_text(text: str, owner: str, repo: str, pr: str) -> str:
    host = f"https://{owner}.github.io/{repo}/"
    preview = f"https://{owner}.github.io/{repo}/pr/{pr}/docs/"
    # str.replace does not rescan the inserted text. Hold the preview prefix
    # out of the second replace so a later run does not nest pr/<n>/docs/.
    text = text.replace(preview, _SENTINEL).replace(host, preview).replace(_SENTINEL, preview)
    for quote in ('"', "'"):
        old = f"{quote}/{repo}/"
        new = f"{quote}/{repo}/pr/{pr}/docs/"
        parts = text.split(old)
        if len(parts) == 1:
            continue
        built = [parts[0]]
        for part in parts[1:]:
            built.append(old if part.startswith("pr/") else new)
            built.append(part)
        text = "".join(built)
    return text


def add_robots(text: str) -> str:
    if 'name="robots"' in text or "name='robots'" in text:
        return text
    match = _HEAD.search(text)
    if match is None:
        return text
    return text[: match.end()] + _ROBOTS + text[match.end() :]


def rewrite_tree(dest: Path, owner: str, repo: str, pr: str) -> None:
    for path in dest.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        text = path.read_bytes().decode("utf-8")
        updated = rewrite_text(text, owner, repo, pr)
        if path.suffix.lower() == ".html":
            updated = add_robots(updated)
        if updated != text:
            path.write_bytes(updated.encode("utf-8"))


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) != 3:
        print("preview_docs: usage: preview_docs.py DEST OWNER/REPO PR", file=sys.stderr)
        return 1
    dest_s, repo_spec, pr = args
    if re.fullmatch(r"[0-9]+", pr) is None:
        print(f"preview_docs: bad PR number: {pr}", file=sys.stderr)
        return 1
    owner, sep, repo = repo_spec.partition("/")
    if sep == "" or owner == "" or repo == "" or "/" in repo:
        print(f"preview_docs: repo must be owner/name: {repo_spec}", file=sys.stderr)
        return 1
    dest = Path(dest_s)
    if not dest.is_dir():
        print(f"preview_docs: not a directory: {dest}", file=sys.stderr)
        return 1
    rewrite_tree(dest, owner, repo, pr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
