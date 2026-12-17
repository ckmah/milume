"""Headless PNG of the real Landmarks widget, using the user's Chrome."""

from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Self
from urllib.parse import unquote, urlparse

from .landmarks_state import assemble_state

_HOST_HTML = """<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="/widgets.css" />
  <style>
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #111; }
    #host, .milume-widget.landmarks { width: 100%; height: 100%; }
    .landmarks__body { height: 100% !important; min-height: 0 !important; }
  </style>
</head>
<body>
  <div id="host"></div>
  <script type="module">
    const widget = await fetch("/widget.json").then((r) => r.json());
    if (widget.theme === "dark" || widget.theme === "light") {
      document.documentElement.setAttribute("data-theme", widget.theme);
    }
    window.__snapshotInspectOpen = Boolean(widget.state.inspect_open);

    const values = { ...widget.state };
    const listeners = new Map();
    const customHandlers = new Set();

    function emit(key) {
      for (const fn of listeners.get("change:" + key) || []) fn();
      for (const fn of listeners.get("change") || []) fn();
    }

    const model = {
      get(key) { return values[key]; },
      set(key, value) {
        values[key] = value;
        emit(key);
      },
      save_changes() {},
      on(event, fn) {
        if (event === "msg:custom") {
          customHandlers.add(fn);
          return;
        }
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
      },
      off(event, fn) {
        if (event === "msg:custom") {
          customHandlers.delete(fn);
          return;
        }
        listeners.get(event)?.delete(fn);
      },
      send(content) {
        fetch("/command", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(content),
        }).then(async (res) => {
          const payload = await res.json();
          const buffers = (payload.buffers || []).map((b64) => {
            const bin = atob(b64);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out.buffer;
          });
          for (const fn of customHandlers) fn(payload, buffers);
        });
      },
    };

    window.__landmarksModel = model;
    const { default: widgetModule } = await import("/landmarks.mjs");
    const host = document.getElementById("host");
    widgetModule.render({ model, el: host });
    window.__snapshotReady = true;
  </script>
</body>
</html>
"""

_READY_JS = """
(() => {
  const canvas = document.querySelector("canvas.landmarks__webgl");
  if (!canvas) return false;
  if (!window.__snapshotInspectOpen) return true;
  const cube = document.querySelector(".volume-cube__view");
  return Boolean(cube && cube.getAttribute("data-settled") === "true");
})()
"""


def get_chrome() -> str:
    """Return the installed Chrome or Chromium path, or raise a clear error."""
    import os

    from choreographer.browsers.chromium import ChromeNotFoundError, Chromium

    override = os.environ.get("BROWSER_PATH")
    if override:
        return override
    path = Chromium.find_browser(skip_local=True)
    if path:
        return path
    raise ChromeNotFoundError(
        "No Chrome or Chromium found. Install Google Chrome or Chromium, "
        "or set BROWSER_PATH to the browser executable."
    )


def _jsonable(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if hasattr(value, "item"):
        try:
            return value.item()
        except (AttributeError, TypeError, ValueError):
            return str(value)
    return value


def _widget_payload(widget: Any, theme: str | None) -> dict[str, Any]:
    from .fixture_export import FIXTURE_SYNC_KEYS

    state = {key: _jsonable(getattr(widget, key)) for key in FIXTURE_SYNC_KEYS}
    for key in (
        "color",
        "landmarks",
        "neighborhoods",
        "mode",
        "_map_camera",
        "_shell_tab",
        "_inspect_preset",
        "_inspect_camera",
        "_inspect_mode",
        "_inspect_gamma",
        "state",
    ):
        if hasattr(widget, key):
            state[key] = _jsonable(getattr(widget, key))
    state["state"] = assemble_state(widget)
    return {"state": state, "theme": theme}


def _parse_http_range(header: str | None, size: int) -> dict[str, int] | None:
    if not header:
        return None
    if not header.startswith("bytes="):
        return None
    spec = header[6:].strip()
    if "," in spec:
        return None
    start_s, _, end_s = spec.partition("-")
    if start_s == "" and end_s:
        return {"suffixLength": int(end_s)}
    if start_s and end_s == "":
        start = int(start_s)
        return {"offset": start, "length": max(size - start, 0)}
    if start_s and end_s:
        start = int(start_s)
        end = int(end_s)
        return {"offset": start, "length": max(end - start + 1, 0)}
    return None


class _SnapshotHandler(BaseHTTPRequestHandler):
    widget: Any
    theme: str | None
    esm_path: Path
    css_path: Path

    def log_message(self, format: str, *args: object) -> None:
        return

    def _send(self, status: int, body: bytes, content_type: str, extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Range, Content-Type")
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")
        self.send_header("Accept-Ranges", "bytes")
        if extra:
            for key, value in extra.items():
                self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self._send(204, b"", "text/plain")

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        if path in ("/", "/index.html"):
            self._send(200, _HOST_HTML.encode("utf-8"), "text/html; charset=utf-8")
            return
        if path == "/landmarks.mjs":
            self._send(200, self.esm_path.read_bytes(), "text/javascript; charset=utf-8")
            return
        if path == "/widgets.css":
            self._send(200, self.css_path.read_bytes(), "text/css; charset=utf-8")
            return
        if path == "/widget.json":
            body = json.dumps(_widget_payload(self.widget, self.theme)).encode("utf-8")
            self._send(200, body, "application/json")
            return
        if path.startswith("/volume/"):
            self._serve_volume(path[len("/volume/") :])
            return
        self._send(404, b"not found", "text/plain")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/command":
            self._send(404, b"not found", "text/plain")
            return
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length)
        try:
            content = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            self._send(400, b'{"error":"bad json"}', "application/json")
            return
        name = content.get("name")
        msg = content.get("msg")
        handler = getattr(self.widget, name, None) if isinstance(name, str) else None
        if not callable(handler):
            payload = {
                "id": content.get("id"),
                "response": {"ok": False, "status": 404, "error": f"unknown command {name!r}"},
                "buffers": [],
            }
            self._send(200, json.dumps(payload).encode("utf-8"), "application/json")
            return
        response, buffers = handler(msg, [])
        payload = {
            "id": content.get("id"),
            "response": _jsonable(response),
            "buffers": [base64.b64encode(buf).decode("ascii") for buf in buffers],
        }
        self._send(200, json.dumps(payload).encode("utf-8"), "application/json")

    def _serve_volume(self, rel: str) -> None:
        from .volume_comm import read_volume_bytes, resolve_volume_path

        root = getattr(self.widget, "_volume_store_root", None)
        prefixes = getattr(self.widget, "_volume_allow_prefixes", ())
        if root is None:
            self._send(404, b"no volume store", "text/plain")
            return
        path = resolve_volume_path(root, rel, prefixes)
        size = path.stat().st_size if path is not None else 0
        try:
            range_spec = _parse_http_range(self.headers.get("Range"), size)
        except ValueError:
            self._send(400, b"bad range", "text/plain")
            return
        outcome = read_volume_bytes(root, prefixes, rel, range_spec)
        extra = {}
        if outcome.ok and outcome.status == 206 and range_spec is not None and path is not None:
            if "suffixLength" in range_spec:
                start = size - range_spec["suffixLength"]
                end = size - 1
            else:
                start = range_spec["offset"]
                end = start + len(outcome.data) - 1
            extra["Content-Range"] = f"bytes {start}-{end}/{size}"
        body = outcome.data if outcome.ok else (outcome.error or "read failed").encode("utf-8")
        ctype = mimetypes.guess_type(rel)[0] or "application/octet-stream"
        self._send(outcome.status, body, ctype, extra)


class _SnapshotServer:
    def __init__(self, widget: Any, theme: str | None) -> None:
        from ._assets import widget_css, widget_esm

        handler = type(
            "Handler",
            (_SnapshotHandler,),
            {
                "widget": widget,
                "theme": theme,
                "esm_path": widget_esm("landmarks"),
                "css_path": widget_css(),
            },
        )
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        host, port = self.httpd.server_address[:2]
        return f"http://{host}:{port}/"

    def __enter__(self) -> Self:
        self.thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)


async def _capture(url: str, width: int, height: int, inspect_open: bool) -> bytes:
    from choreographer import Browser

    browser = Browser(path=get_chrome())
    await browser.open()
    try:
        tab = await browser.create_tab(url)
        await tab.send_command(
            "Emulation.setDeviceMetricsOverride",
            {
                "width": int(width),
                "height": int(height),
                "deviceScaleFactor": 1,
                "mobile": False,
            },
        )
        await tab.send_command("Page.reload", {"ignoreCache": True})
        deadline = asyncio.get_event_loop().time() + 30
        ready = False
        while asyncio.get_event_loop().time() < deadline:
            result = await tab.send_command(
                "Runtime.evaluate",
                {"expression": _READY_JS, "returnByValue": True},
            )
            ready = bool(
                result.get("result", {}).get("result", {}).get("value")
            )
            if ready:
                break
            await asyncio.sleep(0.15)
        if not ready:
            raise RuntimeError(
                "snapshot timed out waiting for the widget render"
                + (" and the Inspect cube" if inspect_open else "")
            )
        await asyncio.sleep(0.4)
        shot = await tab.send_command("Page.captureScreenshot", {"format": "png"})
        data = shot.get("result", {}).get("data")
        if not data:
            raise RuntimeError("Chrome returned an empty screenshot")
        return base64.b64decode(data)
    finally:
        await browser.close()


def _run_capture(url: str, width: int, height: int, inspect_open: bool) -> bytes:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(_capture(url, width, height, inspect_open))
    raise RuntimeError("snapshot() cannot run inside an active asyncio loop")


def snapshot_widget(
    widget: Any,
    path: str | Path | None = None,
    *,
    width: int = 960,
    height: int = 640,
    state: dict | None = None,
    theme: str | None = None,
) -> bytes:
    """Render ``widget`` headlessly and return PNG bytes. Does not keep a temporary state."""
    if theme is not None and theme not in ("light", "dark"):
        from .landmarks import StateError

        raise StateError("theme must be 'light', 'dark', or None")
    if not isinstance(width, int) or not isinstance(height, int) or width <= 0 or height <= 0:
        from .landmarks import StateError

        raise StateError("width and height must be positive integers")

    saved = None
    if state is not None:
        saved = assemble_state(widget)
        widget.state = state
    try:
        inspect_open = bool(getattr(widget, "inspect_open", False))
        with _SnapshotServer(widget, theme) as server:
            png = _run_capture(server.url, width, height, inspect_open)
    finally:
        if saved is not None:
            widget.state = saved
    if path is not None:
        out = Path(path)
        out.write_bytes(png)
    return png
