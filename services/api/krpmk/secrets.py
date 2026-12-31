"""Keys for the person's own sources, in a file only they can read.

Never in the database, a log or an answer from the API.
"""

import json
import os
from pathlib import Path


class Secrets:
    def __init__(self, folder: Path):
        self._path = folder / "secrets.json"

    def _read(self) -> dict:
        try:
            return json.loads(self._path.read_text())
        except (FileNotFoundError, ValueError):
            return {}

    def headers(self, source: str) -> dict[str, str]:
        entry = self._read().get(source)
        return {entry["header"]: entry["value"]} if entry else {}

    def set(self, source: str, header: str | None, value: str | None):
        everything = self._read()
        everything.pop(source, None)
        if header and value:
            everything[source] = {"header": header, "value": value}
        temporary = self._path.with_suffix(".tmp")
        temporary.unlink(missing_ok=True)
        with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            json.dump(everything, f)
        temporary.replace(self._path)
