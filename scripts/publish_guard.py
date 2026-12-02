#!/usr/bin/env python3
"""Fail a tag publish unless main contains the commit, required CI is green, and CHANGELOG is released.

    scripts/publish_guard.py --version 2.2.0 --sha "$GITHUB_SHA"
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "ckmah/milume"

# Ruleset "main: require demo-pins". Skipped counts as passing. Neutral does not.
REQUIRED_CHECKS = (
    "demo-pins",
    "gate",
    "e2e-scope",
    "ci-legs",
    "public-api",
    "pr-hygiene",
    "ui-pr-policy",
    "agent-policy-tests",
)


def changelog_ok(text: str, version: str) -> str | None:
    if "(unreleased)" in text.lower():
        return "CHANGELOG.md contains '(unreleased)'"
    if not re.search(rf"(?m)^## {re.escape(version)}(?:\s|$)", text):
        return f"CHANGELOG.md has no '## {version}' section"
    return None


def ancestor_ok(sha: str, main_ref: str, *, run) -> str | None:
    result = run(["git", "merge-base", "--is-ancestor", sha, main_ref])
    if result.returncode == 0:
        return None
    if result.returncode == 1:
        return f"{sha} is not an ancestor of {main_ref}"
    detail = (result.stderr or result.stdout or "").strip()
    return f"git merge-base --is-ancestor failed ({result.returncode}): {detail}"


def latest_runs(check_runs: list[dict]) -> dict[str, dict]:
    latest: dict[str, dict] = {}
    for run in check_runs:
        name = run["name"]
        prev = latest.get(name)
        if prev is None or str(run.get("started_at", "")) > str(prev.get("started_at", "")):
            latest[name] = run
    return latest


def checks_ok(check_runs: list[dict], required: tuple[str, ...] = REQUIRED_CHECKS) -> list[str]:
    latest = latest_runs(check_runs)
    bad = []
    for name in required:
        run = latest.get(name)
        if run is None:
            bad.append(f"{name}: missing")
            continue
        status = run.get("status")
        conclusion = run.get("conclusion")
        if status == "completed" and conclusion in {"success", "skipped"}:
            continue
        bad.append(f"{name}: {status}/{conclusion}")
    return bad


def fetch_check_runs(repo: str, sha: str, *, run) -> list[dict]:
    result = run(
        [
            "gh",
            "api",
            "--paginate",
            "--slurp",
            f"repos/{repo}/commits/{sha}/check-runs?per_page=100",
        ]
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "gh api check-runs failed").strip()
        raise RuntimeError(detail)
    pages = json.loads(result.stdout or "[]")
    runs: list[dict] = []
    for page in pages:
        runs.extend(page.get("check_runs", []))
    return runs


def evaluate(text: str, version: str, sha: str, main_ref: str, check_runs: list[dict] | None, *, ancestor) -> list[str]:
    errors = []
    if message := changelog_ok(text, version):
        errors.append(message)
    if message := ancestor_ok(sha, main_ref, run=ancestor):
        errors.append(message)
    if check_runs is None:
        errors.append("check-runs: unavailable")
    else:
        errors.extend(checks_ok(check_runs))
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--version", required=True)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--changelog", type=Path, default=ROOT / "CHANGELOG.md")
    parser.add_argument("--main-ref", default="origin/main")
    parser.add_argument("--repo", default=REPO)
    args = parser.parse_args(argv)

    def run(cmd: list[str]):
        return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=False)

    check_runs = None
    try:
        check_runs = fetch_check_runs(args.repo, args.sha, run=run)
    except (RuntimeError, json.JSONDecodeError) as exc:
        print(f"publish-guard: {exc}", file=sys.stderr)

    errors = evaluate(
        args.changelog.read_text(encoding="utf-8"),
        args.version,
        args.sha,
        args.main_ref,
        check_runs,
        ancestor=run,
    )
    if errors:
        for error in errors:
            print(f"publish-guard: {error}", file=sys.stderr)
        return 1
    print(f"publish-guard: {args.version} {args.sha} ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
