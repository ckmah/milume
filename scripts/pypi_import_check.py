#!/usr/bin/env python3
"""Install milume==VERSION from PyPI and assert milume.__version__.

Retries install failures for about three minutes so the index can catch up.
A version mismatch fails on the first successful install.

    scripts/pypi_import_check.py 2.2.0
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
import time
from pathlib import Path


def wait_import(version: str, *, install, read_version, seconds: float = 180, pause=None, now=None) -> None:
    clock = now or time.monotonic
    sleep = pause or (lambda: time.sleep(20))
    deadline = clock() + seconds
    last = "pip install failed"
    while True:
        try:
            install(version)
        except Exception as exc:
            last = str(exc) or "pip install failed"
            if clock() >= deadline:
                raise SystemExit(last)
            sleep()
            continue
        got = read_version()
        if got != version:
            raise SystemExit(f"__version__ {got!r} != {version!r}")
        return


def _venv_python(root: Path) -> Path:
    subprocess.run([sys.executable, "-m", "venv", str(root)], check=True)
    return root / "bin" / "python"


def _install(python: Path, version: str) -> None:
    subprocess.run(
        [str(python), "-m", "pip", "install", "--disable-pip-version-check", "--timeout", "30", f"milume=={version}"],
        check=True,
    )


def _read_version(python: Path) -> str:
    out = subprocess.run(
        [str(python), "-c", "import milume; print(milume.__version__)"],
        check=True,
        capture_output=True,
        text=True,
    )
    return out.stdout.strip()


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) != 1:
        print("usage: pypi_import_check.py X.Y.Z", file=sys.stderr)
        return 2
    version = args[0]
    root = Path(tempfile.mkdtemp(prefix="milume-pypi-"))
    python = _venv_python(root)
    wait_import(version, install=lambda v: _install(python, v), read_version=lambda: _read_version(python))
    print(f"pypi-import: milume {version}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
