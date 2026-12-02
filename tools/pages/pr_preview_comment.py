#!/usr/bin/env python3
"""Upsert the sticky preview comment on a pull request."""

from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys

MARKER = "<!-- milume-pr-preview -->"


def gh(*args: str, input_text: str | None = None) -> str:
    env = os.environ.copy()
    token = env.get("GH_TOKEN") or env.get("GITHUB_TOKEN")
    if token:
        env["GH_TOKEN"] = token
    result = subprocess.run(
        ["gh", *args],
        check=True,
        text=True,
        input=input_text,
        capture_output=True,
        env=env,
    )
    return result.stdout


def pages_base(pr: str) -> str:
    repo = os.environ.get("GITHUB_REPOSITORY", "ckmah/milume")
    owner, name = repo.split("/", 1)
    return f"https://{owner}.github.io/{name}/pr/{pr}/"


def _has_link(body: str, label: str) -> bool:
    return f"[{label}](" in body


def body_for(
    pr: str,
    sha: str,
    removed: bool = False,
    widget_only: bool = False,
    docs: bool = False,
    previous: str = "",
) -> str:
    if removed:
        return (
            f"{MARKER}\n"
            "## Preview\n\n"
            f"The preview for `{sha}` was removed. `/pr/{pr}/` is no longer published.\n"
        )
    if docs:
        widget = _has_link(previous, "Widget harness")
        design = _has_link(previous, "Design system")
        show_docs = True
    else:
        widget = True
        design = not widget_only
        show_docs = _has_link(previous, "Docs")
    base = pages_base(pr)
    rows: list[str] = []
    if widget:
        rows.append(f"- [Widget harness]({base})")
    if design:
        rows.append(f"- [Design system]({base}design-system/)")
    if show_docs:
        rows.append(f"- [Docs]({base}docs/)")
    links = "\n".join(rows)
    if links:
        links += "\n"
    return (
        f"{MARKER}\n"
        "## Preview\n\n"
        f"Head `{sha}`\n\n"
        f"{links}\n"
        "These previews are ephemeral. Closing the PR deletes the directory.\n"
    )


def _parse_comment_row(line: str) -> tuple[str, str] | None:
    line = line.strip()
    if not line:
        return None
    if line.startswith('"'):
        line = json.loads(line)
    comment_id, sep, encoded = line.partition("\t")
    if not sep or not encoded:
        return None
    return comment_id, base64.b64decode(encoded).decode("utf-8")


def existing_comment(repo: str, pr: str) -> tuple[str, str] | None:
    raw = gh(
        "api",
        "--paginate",
        f"repos/{repo}/issues/{pr}/comments",
        "--jq",
        f'.[] | select(.body | contains("{MARKER}")) | [.id, (.body | @base64)] | @tsv',
    )
    for line in raw.splitlines():
        parsed = _parse_comment_row(line)
        if parsed:
            return parsed
    return None


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pr", required=True)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--removed", action="store_true")
    parser.add_argument("--widget-only", action="store_true")
    parser.add_argument("--docs", action="store_true")
    args = parser.parse_args()
    if not args.pr.isdigit():
        sys.exit("pr_preview_comment: PR number must be digits")
    repo = os.environ.get("GITHUB_REPOSITORY", "ckmah/milume")
    found = existing_comment(repo, args.pr)
    previous = found[1] if found else ""
    payload = json.dumps(
        {
            "body": body_for(
                args.pr,
                args.sha,
                removed=args.removed,
                widget_only=args.widget_only,
                docs=args.docs,
                previous=previous,
            )
        }
    )
    if found:
        gh(
            "api",
            "--method",
            "PATCH",
            f"repos/{repo}/issues/comments/{found[0]}",
            "--input",
            "-",
            input_text=payload,
        )
        print(f"updated comment {found[0]}")
    else:
        gh(
            "api",
            "--method",
            "POST",
            f"repos/{repo}/issues/{args.pr}/comments",
            "--input",
            "-",
            input_text=payload,
        )
        print("created preview comment")


if __name__ == "__main__":
    main()
