"""Where things live and how the server identifies itself."""

import os
from pathlib import Path

VERSION = "0.1.0"
HOST = os.environ.get("KRPMK_HOST", "127.0.0.1")
PORT = int(os.environ.get("KRPMK_PORT", "47808"))
PACKAGE = Path(__file__).parent
BUNDLED = PACKAGE / "data"

# Sources ask automated clients to identify the software. Nothing about the
# person or the machine belongs here.
USER_AGENT = os.environ.get("KRPMK_USER_AGENT", "osint-observatory/0.1 (self-hosted reader)")


def data_dir() -> Path:
    base = os.environ.get("KRPMK_DATA")
    if base:
        path = Path(base)
    else:
        path = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "krpmk"
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


def web_dir() -> Path | None:
    """The built interface: beside the package when installed, else in the repo."""
    for path in (os.environ.get("KRPMK_WEB"), PACKAGE / "web", PACKAGE.parents[2] / "apps/web/dist"):
        if path and (Path(path) / "index.html").is_file():
            return Path(path)
    return None
