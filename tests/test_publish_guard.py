import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("publish_guard", ROOT / "scripts" / "publish_guard.py")
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class Result:
    def __init__(self, code, stdout="", stderr=""):
        self.returncode = code
        self.stdout = stdout
        self.stderr = stderr


def ancestor(code):
    def run(cmd):
        assert cmd[:3] == ["git", "merge-base", "--is-ancestor"]
        return Result(code)

    return run


def run_for(sha, main_ref):
    return Result(0)


GREEN = {"status": "completed", "conclusion": "success", "started_at": "2026-12-02T00:00:00Z"}


def runs_for(names, **overrides):
    out = []
    for name in names:
        run = {"name": name, **GREEN, **overrides.get(name, {})}
        out.append(run)
    return out


def test_released_changelog_and_green_checks_pass():
    text = "# Changelog\n\n## 2.2.0 (2026-12-02)\n\n- shipped\n"
    errors = guard.evaluate(text, "2.2.0", "abc", "origin/main", runs_for(guard.REQUIRED_CHECKS), ancestor=ancestor(0))
    assert errors == []


def test_unreleased_marker_fails():
    text = "## 2.2.0 (unreleased)\n\n- x\n"
    errors = guard.evaluate(text, "2.2.0", "abc", "origin/main", runs_for(guard.REQUIRED_CHECKS), ancestor=ancestor(0))
    assert errors == ["CHANGELOG.md contains '(unreleased)'"]


def test_missing_heading_fails():
    errors = guard.evaluate("# Changelog\n", "2.2.0", "abc", "origin/main", runs_for(guard.REQUIRED_CHECKS), ancestor=ancestor(0))
    assert any("no '## 2.2.0'" in error for error in errors)


def test_prefix_version_does_not_count():
    text = "## 2.2.0rc1\n\n- rc\n"
    errors = guard.changelog_ok(text, "2.2.0")
    assert errors == "CHANGELOG.md has no '## 2.2.0' section"


def test_commit_not_on_main_fails():
    text = "## 2.2.0 (2026-12-02)\n\n- x\n"
    errors = guard.evaluate(text, "2.2.0", "abc", "origin/main", runs_for(guard.REQUIRED_CHECKS), ancestor=ancestor(1))
    assert "abc is not an ancestor of origin/main" in errors


def test_missing_and_red_checks_fail_and_skipped_passes():
    runs = runs_for(guard.REQUIRED_CHECKS)
    runs = [run for run in runs if run["name"] != "gate"]
    runs.append({"name": "public-api", "status": "completed", "conclusion": "failure", "started_at": "2026-12-02T01:00:00Z"})
    runs.append({"name": "demo-pins", "status": "completed", "conclusion": "skipped", "started_at": "2026-12-02T02:00:00Z"})
    bad = guard.checks_ok(runs)
    assert "gate: missing" in bad
    assert "public-api: completed/failure" in bad
    assert not any(item.startswith("demo-pins:") for item in bad)


def test_latest_run_wins():
    runs = runs_for(["gate"])
    runs.append({"name": "gate", "status": "completed", "conclusion": "failure", "started_at": "2026-12-01T00:00:00Z"})
    assert guard.checks_ok(runs, ("gate",)) == []


def test_pending_and_neutral_fail():
    pending = [{"name": "gate", "status": "in_progress", "conclusion": None, "started_at": "2026-12-02T00:00:00Z"}]
    neutral = [{"name": "gate", "status": "completed", "conclusion": "neutral", "started_at": "2026-12-02T00:00:00Z"}]
    assert guard.checks_ok(pending, ("gate",)) == ["gate: in_progress/None"]
    assert guard.checks_ok(neutral, ("gate",)) == ["gate: completed/neutral"]


def test_fetch_check_runs_flattens_pages_and_fails_closed():
    pages = json.dumps([{"check_runs": [{"name": "gate"}]}, {"check_runs": [{"name": "demo-pins"}]}])

    def run(cmd):
        assert "check-runs" in cmd[-1]
        return Result(0, stdout=pages)

    assert [run["name"] for run in guard.fetch_check_runs("ckmah/milume", "abc", run=run)] == ["gate", "demo-pins"]

    def fail(cmd):
        return Result(1, stderr="HTTP 403")

    try:
        guard.fetch_check_runs("ckmah/milume", "abc", run=fail)
    except RuntimeError as exc:
        assert "403" in str(exc)
    else:
        raise AssertionError("expected RuntimeError")


def test_unavailable_check_runs_are_a_failure():
    text = "## 2.2.0 (2026-12-02)\n\n- x\n"
    errors = guard.evaluate(text, "2.2.0", "abc", "origin/main", None, ancestor=ancestor(0))
    assert "check-runs: unavailable" in errors
