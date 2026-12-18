"""Public ``w.state`` dict: assemble, merge or replace, and validate.

The live values stay on the widget traits. ``state`` is the JSON view of
camera, cells, image, z, tab, and inspect. ``color`` is not part of it.
"""

from __future__ import annotations

import copy
import math
from typing import Any

STATE_KEYS = ("camera", "cells", "image", "z", "tab", "inspect")
TAB_VALUES = ("layers", "explore", "info", "inspect")
PRESET_VALUES = ("top", "iso", "side")
MODE_VALUES = ("additive", "mip")

CELLS_KEYS = (
    "visible",
    "opacity",
    "point_size",
    "palette",
    "vmin",
    "vmax",
    "diverging",
    "log1p",
)
IMAGE_KEYS = ("visible", "alpha", "channels")
CHANNEL_KEYS = ("name", "visible", "contrast_limits", "alpha", "tint")
Z_KEYS = ("focus_um", "band_lo_um", "band_hi_um")
INSPECT_KEYS = (
    "open",
    "cx",
    "cy",
    "size_um",
    "cut",
    "preset",
    "camera",
    "mode",
    "gamma",
)
CAMERA_KEYS = ("target", "zoom")
INSPECT_CAMERA_KEYS = ("rotation_x", "rotation_orbit", "zoom", "target")

# Internal synced traits that carry the fields the chrome used to keep local.
STATE_SOURCE_TRAITS = (
    "point_size",
    "_cells_visible",
    "_cells_opacity",
    "_look",
    "_image_visible",
    "_image_alpha",
    "_image_channels",
    "z_focus_um",
    "z_band_lo_um",
    "z_band_hi_um",
    "inspect_open",
    "inspect_cx",
    "inspect_cy",
    "inspect_size_um",
    "volume_cut",
    "_map_camera",
    "_shell_tab",
    "_inspect_preset",
    "_inspect_camera",
    "_inspect_mode",
    "_inspect_gamma",
)


def _error(message: str) -> None:
    from .landmarks import StateError

    raise StateError(message)


def _is_number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _as_float(value: object, label: str) -> float:
    if not _is_number(value):
        _error(f"{label} must be a finite number")
    return float(value)


def _as_bool(value: object, label: str) -> bool:
    if not isinstance(value, bool):
        _error(f"{label} must be a bool")
    return value


def _as_dict(value: object, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        _error(f"{label} must be a dict")
    return value


def _reject_unknown(data: dict[str, Any], allowed: tuple[str, ...], label: str) -> None:
    unknown = [key for key in data if key not in allowed]
    if unknown:
        _error(f"unknown {label} key(s) {unknown!r}")


def _channel_names(widget: Any) -> list[str]:
    rows = list(getattr(widget, "_image_channels", None) or [])
    names = [str(row.get("name")) for row in rows if isinstance(row, dict) and row.get("name")]
    if names:
        return names
    volume = getattr(widget, "volume", None) or {}
    channels = volume.get("channels") if isinstance(volume, dict) else None
    if isinstance(channels, list):
        return [str(row.get("name")) for row in channels if isinstance(row, dict) and row.get("name")]
    return []


def _has_3d_volume(widget: Any) -> bool:
    volume = getattr(widget, "volume", None) or {}
    return bool(isinstance(volume, dict) and volume.get("image_url") and volume.get("is_3d"))


def assemble_state(widget: Any) -> dict[str, Any]:
    """Build the public state dict from the widget's live traits."""
    look = dict(getattr(widget, "_look", None) or {})
    channels = []
    for row in list(getattr(widget, "_image_channels", None) or []):
        if not isinstance(row, dict):
            continue
        limits = row.get("contrast_limits") or (0.0, 1.0)
        entry = {
            "name": str(row.get("name", "")),
            "visible": bool(row.get("visible", False)),
            "contrast_limits": [float(limits[0]), float(limits[1])],
            "alpha": float(row.get("alpha", getattr(widget, "_image_alpha", 0.55))),
            "tint": row.get("color") if isinstance(row.get("color"), str) else None,
        }
        channels.append(entry)
    camera = getattr(widget, "_map_camera", None)
    inspect_camera = getattr(widget, "_inspect_camera", None)
    preset = getattr(widget, "_inspect_preset", None)
    if preset == "":
        preset = None
    return {
        "camera": copy.deepcopy(camera) if camera else None,
        "cells": {
            "visible": bool(getattr(widget, "_cells_visible", True)),
            "opacity": float(getattr(widget, "_cells_opacity", 0.8)),
            "point_size": float(getattr(widget, "point_size", 2.0)),
            "palette": list(look.get("point_palette") or []),
            "vmin": float(look.get("color_vmin", 0.0)),
            "vmax": float(look.get("color_vmax", 1.0)),
            "diverging": bool(look.get("color_diverging", False)),
            "log1p": bool(look.get("gene_log1p", False)),
        },
        "image": {
            "visible": bool(getattr(widget, "_image_visible", True)),
            "alpha": float(getattr(widget, "_image_alpha", 0.55)),
            "channels": channels,
        },
        "z": {
            "focus_um": float(getattr(widget, "z_focus_um", 0.0)),
            "band_lo_um": float(getattr(widget, "z_band_lo_um", 0.0)),
            "band_hi_um": float(getattr(widget, "z_band_hi_um", 0.0)),
        },
        "tab": str(getattr(widget, "_shell_tab", "layers") or "layers"),
        "inspect": {
            "open": bool(getattr(widget, "inspect_open", False)),
            "cx": None if getattr(widget, "inspect_cx", None) is None else float(widget.inspect_cx),
            "cy": None if getattr(widget, "inspect_cy", None) is None else float(widget.inspect_cy),
            "size_um": float(getattr(widget, "inspect_size_um", 300.0)),
            "cut": [float(v) for v in list(getattr(widget, "volume_cut", None) or [])],
            "preset": None if preset is None else str(preset),
            "camera": copy.deepcopy(inspect_camera) if inspect_camera else None,
            "mode": str(getattr(widget, "_inspect_mode", "additive") or "additive"),
            "gamma": float(getattr(widget, "_inspect_gamma", 1.0)),
        },
    }


def _merge_dict(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for key, value in patch.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            nested = dict(out[key])
            nested.update(copy.deepcopy(value))
            out[key] = nested
        else:
            out[key] = copy.deepcopy(value)
    return out


def merge_state(current: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    """Partial dicts merge. A dict with every top-level key replaces."""
    incoming = _as_dict(incoming, "state")
    _reject_unknown(incoming, STATE_KEYS, "state")
    if set(incoming) == set(STATE_KEYS):
        return {key: copy.deepcopy(incoming[key]) for key in STATE_KEYS}
    merged = _merge_dict(current, incoming)
    incoming_image = incoming.get("image")
    if isinstance(incoming_image, dict) and isinstance(incoming_image.get("channels"), list):
        current_channels = {
            str(row.get("name")): dict(row)
            for row in list((current.get("image") or {}).get("channels") or [])
            if isinstance(row, dict) and row.get("name")
        }
        next_channels = []
        seen: set[str] = set()
        for row in incoming_image["channels"]:
            if not isinstance(row, dict) or not row.get("name"):
                next_channels.append(row)
                continue
            name = str(row["name"])
            seen.add(name)
            base = current_channels.get(name, {"name": name})
            patched = dict(base)
            patched.update(row)
            next_channels.append(patched)
        for name, row in current_channels.items():
            if name not in seen:
                next_channels.append(row)
        image = dict(merged.get("image") or {})
        image["channels"] = next_channels
        merged["image"] = image
    return merged


def _validate_camera(value: object) -> dict[str, Any] | None:
    if value is None:
        return None
    data = _as_dict(value, "camera")
    _reject_unknown(data, CAMERA_KEYS, "camera")
    if "target" not in data or "zoom" not in data:
        _error("camera needs target [x, y] and zoom")
    target = data["target"]
    if not isinstance(target, (list, tuple)) or len(target) != 2:
        _error("camera.target must be [x, y]")
    return {
        "target": [_as_float(target[0], "camera.target[0]"), _as_float(target[1], "camera.target[1]")],
        "zoom": _as_float(data["zoom"], "camera.zoom"),
    }


def _validate_inspect_camera(value: object) -> dict[str, Any] | None:
    if value is None:
        return None
    data = _as_dict(value, "inspect.camera")
    _reject_unknown(data, INSPECT_CAMERA_KEYS, "inspect.camera")
    for key in INSPECT_CAMERA_KEYS:
        if key not in data:
            _error(f"inspect.camera needs {key}")
    target = data["target"]
    if not isinstance(target, (list, tuple)) or len(target) not in (2, 3):
        _error("inspect.camera.target must be [x, y] or [x, y, z]")
    return {
        "rotation_x": _as_float(data["rotation_x"], "inspect.camera.rotation_x"),
        "rotation_orbit": _as_float(data["rotation_orbit"], "inspect.camera.rotation_orbit"),
        "zoom": _as_float(data["zoom"], "inspect.camera.zoom"),
        "target": [_as_float(v, "inspect.camera.target") for v in target],
    }


def _validate_channels(widget: Any, channels: object) -> list[dict[str, Any]]:
    if not isinstance(channels, list):
        _error("image.channels must be a list")
    known = set(_channel_names(widget))
    current = {
        str(row.get("name")): row
        for row in list(getattr(widget, "_image_channels", None) or [])
        if isinstance(row, dict)
    }
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, raw in enumerate(channels):
        row = _as_dict(raw, f"image.channels[{i}]")
        _reject_unknown(row, CHANNEL_KEYS, "image.channels")
        name = row.get("name")
        if not isinstance(name, str) or not name:
            _error("image.channels entries need a name")
        if name not in known:
            _error(f"unknown image channel {name!r}")
        if name in seen:
            _error(f"duplicate image channel {name!r}")
        seen.add(name)
        base = current.get(name, {})
        visible = row["visible"] if "visible" in row else bool(base.get("visible", False))
        limits = row["contrast_limits"] if "contrast_limits" in row else base.get("contrast_limits", (0.0, 1.0))
        if not isinstance(limits, (list, tuple)) or len(limits) != 2:
            _error(f"image.channels[{name}].contrast_limits must be [min, max]")
        alpha = row["alpha"] if "alpha" in row else float(base.get("alpha", 0.55))
        tint = row["tint"] if "tint" in row else base.get("color")
        if tint is not None and not isinstance(tint, str):
            _error(f"image.channels[{name}].tint must be a string or null")
        alpha_f = _as_float(alpha, f"image.channels[{name}].alpha")
        if not 0.0 <= alpha_f <= 1.0:
            _error(f"image.channels[{name}].alpha must be in [0, 1]")
        out.append(
            {
                "name": name,
                "visible": _as_bool(visible, f"image.channels[{name}].visible"),
                "contrast_limits": [
                    _as_float(limits[0], f"image.channels[{name}].contrast_limits[0]"),
                    _as_float(limits[1], f"image.channels[{name}].contrast_limits[1]"),
                ],
                "alpha": alpha_f,
                "tint": tint,
            }
        )
    return out


def validate_state(widget: Any, state: dict[str, Any]) -> dict[str, Any]:
    """Return a complete valid state, or raise StateError. Does not mutate ``widget``."""
    state = _as_dict(state, "state")
    _reject_unknown(state, STATE_KEYS, "state")
    missing = [key for key in STATE_KEYS if key not in state]
    if missing:
        _error(f"state missing key(s) {missing!r}")

    cells = _as_dict(state["cells"], "cells")
    _reject_unknown(cells, CELLS_KEYS, "cells")
    missing_cells = [key for key in CELLS_KEYS if key not in cells]
    if missing_cells:
        _error(f"cells missing key(s) {missing_cells!r}")
    opacity = _as_float(cells.get("opacity"), "cells.opacity")
    if not 0.0 <= opacity <= 1.0:
        _error("cells.opacity must be in [0, 1]")
    point_size = _as_float(cells.get("point_size"), "cells.point_size")
    if point_size <= 0:
        _error("cells.point_size must be > 0")
    palette = cells.get("palette")
    if not isinstance(palette, list) or not all(isinstance(c, str) for c in palette):
        _error("cells.palette must be a list of colour strings")

    image = _as_dict(state["image"], "image")
    _reject_unknown(image, IMAGE_KEYS, "image")
    missing_image = [key for key in IMAGE_KEYS if key not in image]
    if missing_image:
        _error(f"image missing key(s) {missing_image!r}")
    image_alpha = _as_float(image.get("alpha"), "image.alpha")
    if not 0.0 <= image_alpha <= 1.0:
        _error("image.alpha must be in [0, 1]")

    z = _as_dict(state["z"], "z")
    _reject_unknown(z, Z_KEYS, "z")
    missing_z = [key for key in Z_KEYS if key not in z]
    if missing_z:
        _error(f"z missing key(s) {missing_z!r}")

    tab = state["tab"]
    if tab not in TAB_VALUES:
        _error(f"tab must be one of {TAB_VALUES}")

    inspect = _as_dict(state["inspect"], "inspect")
    _reject_unknown(inspect, INSPECT_KEYS, "inspect")
    missing_inspect = [key for key in INSPECT_KEYS if key not in inspect]
    if missing_inspect:
        _error(f"inspect missing key(s) {missing_inspect!r}")
    inspect_open = _as_bool(inspect.get("open"), "inspect.open")
    if inspect_open and not _has_3d_volume(widget):
        _error("inspect.open needs a 3D image")
    size_um = _as_float(inspect.get("size_um"), "inspect.size_um")
    if size_um <= 0:
        _error("inspect.size_um must be > 0")
    cut = inspect.get("cut")
    if not isinstance(cut, list) or (cut and len(cut) != 6) or not all(_is_number(v) for v in cut):
        _error("inspect.cut must be [] or six finite numbers")
    preset = inspect.get("preset")
    if preset is not None and preset not in PRESET_VALUES:
        _error(f"inspect.preset must be one of {PRESET_VALUES} or null")
    mode = inspect.get("mode")
    if mode not in MODE_VALUES:
        _error(f"inspect.mode must be one of {MODE_VALUES}")
    gamma = _as_float(inspect.get("gamma"), "inspect.gamma")
    if gamma <= 0:
        _error("inspect.gamma must be > 0")
    cx = inspect.get("cx")
    cy = inspect.get("cy")
    if cx is not None:
        cx = _as_float(cx, "inspect.cx")
    if cy is not None:
        cy = _as_float(cy, "inspect.cy")

    return {
        "camera": _validate_camera(state["camera"]),
        "cells": {
            "visible": _as_bool(cells.get("visible"), "cells.visible"),
            "opacity": opacity,
            "point_size": point_size,
            "palette": list(palette),
            "vmin": _as_float(cells.get("vmin"), "cells.vmin"),
            "vmax": _as_float(cells.get("vmax"), "cells.vmax"),
            "diverging": _as_bool(cells.get("diverging"), "cells.diverging"),
            "log1p": _as_bool(cells.get("log1p"), "cells.log1p"),
        },
        "image": {
            "visible": _as_bool(image.get("visible"), "image.visible"),
            "alpha": image_alpha,
            "channels": _validate_channels(widget, image.get("channels")),
        },
        "z": {
            "focus_um": _as_float(z.get("focus_um"), "z.focus_um"),
            "band_lo_um": _as_float(z.get("band_lo_um"), "z.band_lo_um"),
            "band_hi_um": _as_float(z.get("band_hi_um"), "z.band_hi_um"),
        },
        "tab": tab,
        "inspect": {
            "open": inspect_open,
            "cx": cx,
            "cy": cy,
            "size_um": size_um,
            "cut": [float(v) for v in cut],
            "preset": preset,
            "camera": _validate_inspect_camera(inspect.get("camera")),
            "mode": mode,
            "gamma": gamma,
        },
    }


def prepare_state(widget: Any, incoming: object) -> dict[str, Any]:
    """Merge or replace ``incoming`` onto the live state and validate. No mutation."""
    current = assemble_state(widget)
    merged = merge_state(current, incoming)  # type: ignore[arg-type]
    return validate_state(widget, merged)


def apply_state(widget: Any, state: dict[str, Any]) -> None:
    """Write a validated state onto the widget traits."""
    look = dict(getattr(widget, "_look", None) or {})
    look["point_palette"] = list(state["cells"]["palette"])
    look["color_vmin"] = float(state["cells"]["vmin"])
    look["color_vmax"] = float(state["cells"]["vmax"])
    look["color_diverging"] = bool(state["cells"]["diverging"])
    look["gene_log1p"] = bool(state["cells"]["log1p"])

    existing = {
        str(row.get("name")): dict(row)
        for row in list(getattr(widget, "_image_channels", None) or [])
        if isinstance(row, dict)
    }
    channels = []
    for row in state["image"]["channels"]:
        base = existing.get(row["name"], {"name": row["name"]})
        next_row = dict(base)
        next_row["name"] = row["name"]
        next_row["visible"] = bool(row["visible"])
        next_row["contrast_limits"] = [float(row["contrast_limits"][0]), float(row["contrast_limits"][1])]
        next_row["alpha"] = float(row["alpha"])
        if row["tint"] is None:
            next_row.pop("color", None)
        else:
            next_row["color"] = row["tint"]
        channels.append(next_row)

    with widget.hold_sync():
        widget._cells_visible = bool(state["cells"]["visible"])
        widget._cells_opacity = float(state["cells"]["opacity"])
        widget.point_size = float(state["cells"]["point_size"])
        widget._look = look
        widget._image_visible = bool(state["image"]["visible"])
        widget._image_alpha = float(state["image"]["alpha"])
        if channels:
            widget._image_channels = channels
        widget.z_focus_um = float(state["z"]["focus_um"])
        widget.z_band_lo_um = float(state["z"]["band_lo_um"])
        widget.z_band_hi_um = float(state["z"]["band_hi_um"])
        widget._map_camera = copy.deepcopy(state["camera"])
        widget._shell_tab = str(state["tab"])
        widget.inspect_size_um = float(state["inspect"]["size_um"])
        widget.inspect_cx = state["inspect"]["cx"]
        widget.inspect_cy = state["inspect"]["cy"]
        widget.volume_cut = list(state["inspect"]["cut"])
        widget._inspect_preset = state["inspect"]["preset"]
        widget._inspect_camera = copy.deepcopy(state["inspect"]["camera"])
        widget._inspect_mode = str(state["inspect"]["mode"])
        widget._inspect_gamma = float(state["inspect"]["gamma"])
        widget.inspect_open = bool(state["inspect"]["open"])
