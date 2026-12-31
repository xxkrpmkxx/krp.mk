"""Sources a person adds: a feed, JSON, CSV or GeoJSON, by address or from a file."""

import csv
import hashlib
import io
import json

from pydantic import BaseModel, Field, field_validator

from ..feeds import parse_feed, plain, web_link
from ..geo import country_at, valid_point
from ..models import Record, parse_time
from .base import Connector

MAX_RECORDS = 5000
FIELDS = ("id", "title", "summary", "url", "time", "lat", "lon")
# Names that usually mean each field, so most files need no mapping.
_GUESSES = {
    "id": ("id", "guid", "uuid", "key"), "title": ("title", "name", "headline", "label", "event"),
    "summary": ("summary", "description", "text", "details", "note"), "url": ("url", "link", "href", "permalink"),
    "time": ("time", "date", "published", "timestamp", "datetime", "created", "updated"),
    "lat": ("lat", "latitude", "geo_lat"), "lon": ("lon", "lng", "long", "longitude", "geo_long"),
}


class CustomConfig(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    type: str = Field(pattern="^(rss|json|csv|geojson)$")
    url: str | None = Field(default=None, max_length=2000)
    interval: int = Field(default=3600, ge=300, le=30 * 86400)
    items_path: str = Field(default="", max_length=200)
    mapping: dict[str, str] = {}
    license: str = Field(default="", max_length=200)
    attribution: str = Field(default="", max_length=200)
    # Which views show it.
    views: list[str] = ["feed", "world", "discover"]
    # Private stays on this computer and out of everything exported.
    private: bool = True
    own_network: bool = False

    @field_validator("mapping")
    @classmethod
    def known_fields(cls, value):
        if set(value) - set(FIELDS):
            raise ValueError("Unknown field in the mapping")
        return {k: str(v)[:200] for k, v in value.items() if v}


def dig(value, path: str):
    """Follow a.b.0.c into parsed JSON; None when any step is missing."""
    for step in [p for p in path.split(".") if p]:
        if isinstance(value, dict):
            value = value.get(step)
        elif isinstance(value, list) and step.lstrip("-").isdigit() and -len(value) <= int(step) < len(value):
            value = value[int(step)]
        else:
            return None
    return value


def _rows(config: CustomConfig, body: bytes) -> list[dict]:
    if config.type == "csv":
        text = body.decode("utf-8-sig", errors="replace")
        try:
            dialect = csv.Sniffer().sniff(text[:4000], ",;\t|")
        except csv.Error:
            dialect = csv.excel
        return [dict(r) for _, r in zip(range(MAX_RECORDS), csv.DictReader(io.StringIO(text), dialect=dialect))]
    try:
        parsed = json.loads(body)
    except (ValueError, RecursionError) as error:
        raise ValueError(f"This is not valid JSON: {error}") from error
    if config.type == "geojson":
        if not isinstance(parsed, dict) or not isinstance(parsed.get("features"), list):
            raise ValueError("This is JSON, but not a GeoJSON FeatureCollection")
        out = []
        for f in parsed["features"][:MAX_RECORDS]:
            row = dict(f.get("properties") or {})
            g = f.get("geometry") or {}
            if g.get("type") == "Point" and len(g.get("coordinates") or []) >= 2:
                row["lon"], row["lat"] = g["coordinates"][:2]
            if f.get("id") is not None:
                row.setdefault("id", f["id"])
            out.append(row)
        return out
    items = dig(parsed, config.items_path) if config.items_path else parsed
    if isinstance(items, dict) and not config.items_path:
        # The usual shape: one list inside an envelope.
        lists = [k for k, v in items.items() if isinstance(v, list) and v and isinstance(v[0], dict)]
        if len(lists) != 1:
            raise ValueError("Say where the list is. The top level has: " + ", ".join(list(items)[:12]))
        items = items[lists[0]]
    if not isinstance(items, list):
        raise ValueError(f"There is no list at “{config.items_path or 'the top level'}”")
    return [i if isinstance(i, dict) else {"title": i} for i in items[:MAX_RECORDS]]


def guess_mapping(row: dict) -> dict[str, str]:
    lower = {k.lower(): k for k in row}
    return {f: lower[g] for f in FIELDS for g in reversed(_GUESSES[f]) if g in lower}


class CustomConnector(Connector):
    area = "Yours"

    def __init__(self, id: str, config: CustomConfig):
        self.id = id
        self.config = config
        self.name = config.name
        self.type = config.type
        self.description = "A source you added."
        self.coverage = "Whatever the source chooses to include."
        self.homepage = config.url or ""
        self.license = config.license or "Not stated"
        self.attribution = config.attribution or config.name
        self.urls = {"body": config.url} if config.url else {}
        self.interval = config.interval if config.url else 0
        self.classification = "private" if config.private else "public"
        self.replace = not config.url

    def rows(self, body: bytes) -> tuple[list[dict], dict[str, str]]:
        """The source's own rows and the mapping in use, for the preview."""
        if self.config.type == "rss":
            entries = parse_feed(body)[1][:MAX_RECORDS]
            return entries, {"title": "title", "summary": "summary", "url": "url", "time": "published", "id": "id", "lat": "lat", "lon": "lon"}
        rows = _rows(self.config, body)
        return rows, (guess_mapping(rows[0]) if rows else {}) | self.config.mapping

    def parse(self, bodies):
        rows, mapping = self.rows(bodies["body"])
        out = []
        for row in rows:
            def get(name, row=row):
                value = dig(row, mapping[name]) if name in mapping else None
                return None if isinstance(value, (dict, list)) else value

            title = plain(str(get("title") or ""), 300)
            link = web_link(str(get("url") or ""))
            if not title and not link:
                continue
            key = str(get("id") or link or json.dumps(row, sort_keys=True, default=str))
            point = valid_point(get("lat"), get("lon"))
            when = parse_time(get("time"))
            out.append(Record(
                id=f"{self.id}:{hashlib.sha256(key.encode()).hexdigest()[:20]}", kind="item", title=title or link,
                summary=plain(str(get("summary") or "")), url=link, lat=point[0] if point else None, lon=point[1] if point else None,
                precision="approximate" if point else None, country=country_at(*point) if point else None, event_time=when, published=when,
                status="reported", classification=self.classification, data={"source_name": self.name, "views": self.config.views},
            ))
        if rows and not out:
            raise ValueError("None of the rows has a title or a link. Map a field to “title”. The first row has: " + ", ".join(list(rows[0])[:15]))
        return out

    def describe(self):
        return super().describe() | {"builtin": False, "config": self.config.model_dump()}
