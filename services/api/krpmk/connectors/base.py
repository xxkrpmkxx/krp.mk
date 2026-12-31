"""What a source has to say about itself, and the one method it has to write."""

import json
from datetime import UTC, datetime, timedelta

from ..models import Record, iso

HOUR = 3600
DAY = 24 * HOUR


class Connector:
    id = ""
    name = ""
    version = "1"
    type = "json"
    area = ""
    # What it is, in a sentence, and what it does not cover.
    description = ""
    coverage = ""
    homepage = ""
    terms_url = ""
    license = ""
    attribution = ""
    # Name of each download to its address. parse() gets the bodies by name.
    urls: dict[str, str] = {}
    interval = DAY
    max_bytes = 20_000_000
    enabled = True
    classification = "public"
    # Whether a record the source no longer lists should go away here too.
    replace = False
    # How long to keep records after their own date, for sources with a rolling window.
    keep_days: int | None = None
    # Kept as they came rather than as records: rebuild() combines them.
    raw = False

    def parse(self, bodies: dict[str, bytes]) -> list[Record]:
        raise NotImplementedError

    def tally(self, bodies: dict[str, bytes]) -> int:
        """How many things there are in what was kept as it came."""
        return sum(len(json.loads(b)) for b in bodies.values())

    def oldest(self) -> str | None:
        return iso(datetime.now(UTC) - timedelta(days=self.keep_days)) if self.keep_days else None

    def describe(self) -> dict:
        return {
            "id": self.id, "name": self.name, "version": self.version, "type": self.type, "area": self.area,
            "description": self.description, "coverage": self.coverage, "homepage": self.homepage,
            "terms_url": self.terms_url, "license": self.license, "attribution": self.attribution,
            "urls": list(self.urls.values()), "interval": self.interval, "classification": self.classification,
            "builtin": True,
        }
