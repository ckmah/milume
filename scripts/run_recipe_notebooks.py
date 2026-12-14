"""Run each recipe notebook headlessly and fail on any cell error.

Same check as scripts/release-demo-check.sh: ``marimo export html`` executes
the notebook, and a cell error fails the run. The HTML file is temporary and
is not published.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

from recipe_gallery import notebook_paths


def cell_errors(html: str) -> list[str]:
    decoder = json.JSONDecoder()
    start = html.index("{", html.index('"session":'))
    session, _ = decoder.raw_decode(html[start:])
    errors: list[str] = []
    for cell in session["cells"]:
        cell_id = str(cell.get("id", ""))
        for output in cell.get("outputs", []):
            blob = json.dumps(output)
            if (
                output.get("type") == "error"
                or "MarimoExceptionRaisedError" in blob
                or "marimo-error" in blob
            ):
                errors.append(cell_id)
        for output in cell.get("console", []):
            if "Traceback" in str(output.get("text", "")):
                errors.append(cell_id)
    return errors


def run_notebook(notebook: Path, out: Path) -> int:
    proc = subprocess.run(
        [
            sys.executable,
            "-m",
            "marimo",
            "export",
            "html",
            str(notebook),
            "-o",
            str(out),
            "--no-sandbox",
            "-f",
        ],
        check=False,
    )
    export_rc = proc.returncode
    html = out.read_text(encoding="utf-8") if out.is_file() else ""
    errors = cell_errors(html) if '"session":' in html else ["missing-session"]
    ok = export_rc == 0 and not errors
    print(
        f"{notebook.name}: exit={export_rc} errors={len(errors)} {sorted(set(errors))}"
    )
    return 0 if ok else 1


def main() -> int:
    notebooks = notebook_paths()
    if not notebooks:
        print("run-recipe-notebooks: no notebooks under demos/recipes", file=sys.stderr)
        return 1
    failed = 0
    with tempfile.TemporaryDirectory(prefix="milume-recipe-") as tmp:
        root = Path(tmp)
        for notebook in notebooks:
            failed |= run_notebook(notebook, root / f"{notebook.stem}.html")
    if failed:
        print("run-recipe-notebooks: FAIL", file=sys.stderr)
        return 1
    print("run-recipe-notebooks: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
