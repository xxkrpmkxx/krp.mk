"""The Omarchy desktop's colours, when there is an Omarchy desktop."""

import os
import re
import tomllib
from pathlib import Path

_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


def omarchy_theme() -> dict | None:
    state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state")
    try:
        colors = tomllib.loads((state / "omarchy/current/theme/colors.toml").read_text())
    except (OSError, ValueError):
        return None
    flat = {k: v for k, v in colors.items() if isinstance(v, str) and _COLOR.match(v)}
    return flat if {"accent", "background", "foreground"} <= set(flat) else None
