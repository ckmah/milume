#!/usr/bin/env python3
"""Exit 0 when a CI roll-up is green.

`pages` passes when the path filter succeeded and the build succeeded, or the
build was skipped because the filter said not to build.

`tests` passes when change detection succeeded and the test job succeeded or
was skipped by that filter.

    PATHS_RESULT=success BUILD_RESULT=skipped SHOULD_BUILD=false scripts/ci_rollup.py pages
    CHANGES_RESULT=success TEST_RESULT=success scripts/ci_rollup.py tests
"""

from __future__ import annotations

import os
import sys


def status_ok(result: str, *, allow_skip: bool) -> bool:
    if result == "success":
        return True
    return bool(allow_skip and result == "skipped")


def pages_ok(paths_result: str, build_result: str, *, should_build: bool) -> bool:
    return status_ok(paths_result, allow_skip=False) and status_ok(build_result, allow_skip=not should_build)


def tests_ok(changes_result: str, test_result: str) -> bool:
    return status_ok(changes_result, allow_skip=False) and status_ok(test_result, allow_skip=True)


def _flag(value: str) -> bool:
    if value == "true":
        return True
    if value == "false":
        return False
    raise SystemExit(f"ci-rollup: expected true or false, got {value!r}")


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) != 1 or args[0] not in {"pages", "tests"}:
        print("usage: ci_rollup.py pages|tests", file=sys.stderr)
        return 2
    mode = args[0]
    if mode == "pages":
        ok = pages_ok(
            os.environ["PATHS_RESULT"],
            os.environ["BUILD_RESULT"],
            should_build=_flag(os.environ["SHOULD_BUILD"]),
        )
    else:
        ok = tests_ok(os.environ["CHANGES_RESULT"], os.environ["TEST_RESULT"])
    if not ok:
        print(f"ci-rollup: {mode} failed", file=sys.stderr)
        return 1
    print(f"ci-rollup: {mode} ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
