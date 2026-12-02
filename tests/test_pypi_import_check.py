import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("pypi_import_check", ROOT / "scripts" / "pypi_import_check.py")
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


def test_retries_install_failures_then_imports():
    calls = {"n": 0}

    def install(version):
        assert version == "2.2.0"
        calls["n"] += 1
        if calls["n"] < 3:
            raise RuntimeError("index")

    check.wait_import(
        "2.2.0",
        install=install,
        read_version=lambda: "2.2.0",
        seconds=180,
        pause=lambda: None,
        now=lambda: 0,
    )
    assert calls["n"] == 3


def test_version_mismatch_does_not_retry():
    calls = {"n": 0}

    def install(version):
        calls["n"] += 1

    with pytest.raises(SystemExit, match="__version__"):
        check.wait_import(
            "2.2.0",
            install=install,
            read_version=lambda: "2.1.0",
            seconds=180,
            pause=lambda: None,
            now=lambda: 0,
        )
    assert calls["n"] == 1


def test_gives_up_when_the_deadline_passes():
    clock = {"t": 0}

    def now():
        return clock["t"]

    def pause():
        clock["t"] = 180

    def install(version):
        raise RuntimeError("index")

    with pytest.raises(SystemExit, match="index"):
        check.wait_import(
            "2.2.0",
            install=install,
            read_version=lambda: "2.2.0",
            seconds=180,
            pause=pause,
            now=now,
        )
