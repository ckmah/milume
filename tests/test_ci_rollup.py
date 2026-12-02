import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("ci_rollup", ROOT / "scripts" / "ci_rollup.py")
rollup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rollup)


def test_status_ok_allows_skip_only_when_asked():
    assert rollup.status_ok("success", allow_skip=False)
    assert rollup.status_ok("skipped", allow_skip=True)
    assert not rollup.status_ok("skipped", allow_skip=False)
    assert not rollup.status_ok("failure", allow_skip=True)
    assert not rollup.status_ok("cancelled", allow_skip=True)


def test_pages_skip_passes_only_when_the_build_was_not_required():
    assert rollup.pages_ok("success", "skipped", should_build=False)
    assert rollup.pages_ok("success", "success", should_build=True)
    assert not rollup.pages_ok("success", "skipped", should_build=True)
    assert not rollup.pages_ok("success", "failure", should_build=True)
    assert not rollup.pages_ok("failure", "skipped", should_build=False)
    assert not rollup.pages_ok("skipped", "skipped", should_build=False)


def test_tests_skip_passes_when_change_detection_succeeded():
    assert rollup.tests_ok("success", "success")
    assert rollup.tests_ok("success", "skipped")
    assert not rollup.tests_ok("success", "failure")
    assert not rollup.tests_ok("failure", "skipped")
    assert not rollup.tests_ok("success", "cancelled")


def test_cli_pages_and_tests(monkeypatch):
    monkeypatch.setenv("PATHS_RESULT", "success")
    monkeypatch.setenv("BUILD_RESULT", "skipped")
    monkeypatch.setenv("SHOULD_BUILD", "false")
    assert rollup.main(["pages"]) == 0
    monkeypatch.setenv("BUILD_RESULT", "failure")
    monkeypatch.setenv("SHOULD_BUILD", "true")
    assert rollup.main(["pages"]) == 1
    monkeypatch.setenv("CHANGES_RESULT", "success")
    monkeypatch.setenv("TEST_RESULT", "skipped")
    assert rollup.main(["tests"]) == 0
    monkeypatch.setenv("TEST_RESULT", "failure")
    assert rollup.main(["tests"]) == 1
