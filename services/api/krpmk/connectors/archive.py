"""The reference material that ships with the app: incidents, signals and bands."""

import json

from ..config import BUNDLED
from ..geo import centre
from ..models import Record
from .base import Connector


class Archive(Connector):
    id = "archive"
    name = "KRP.MK reference archive"
    area = "Reference"
    type = "bundled"
    description = "Historical incidents, notable signals and a frequency guide, each entry with links to what it is based on."
    coverage = "A small hand-picked selection, not a complete history. Its absence of an event means nothing."
    homepage = ""
    license = "CC BY 4.0"
    attribution = "KRP.MK contributors"
    interval = 0
    replace = True

    def load(self) -> dict[str, bytes]:
        return {n: (BUNDLED / f"{n}.json").read_bytes() for n in ("incidents", "signals", "bands") if (BUNDLED / f"{n}.json").exists()}

    def parse(self, bodies):
        out = []
        for i in json.loads(bodies.get("incidents", b"[]")):
            place = centre(i.get("country"))
            out.append(Record(
                id=f"incident:{i['id']}", kind="incident", title=i["title"], summary=i["summary"], url=i["sources"][0]["url"],
                lat=place[0] if place else None, lon=place[1] if place else None, precision="country" if place else None,
                country=i.get("country"), event_time=i.get("event_date"), published=i.get("published_date"), status="historical",
                confidence="verified", data={k: v for k, v in i.items() if k not in ("id", "title", "summary")},
            ))
        for s in json.loads(bodies.get("signals", b"[]")):
            out.append(Record(
                id=f"signal:{s['id']}", kind="signal", title=s["name"], summary=s["summary"], url=s["sources"][0]["url"] if s["sources"] else None,
                lat=s.get("lat"), lon=s.get("lon"), precision=s.get("location_precision") if s.get("lat") is not None else None,
                country=s.get("country"), event_time=None, status="historical" if s["status"] == "historic" else "documented",
                data={("signal_kind" if k == "kind" else "activity" if k == "status" else k): v for k, v in s.items() if k not in ("id", "name", "summary", "lat", "lon")},
            ))
        for b in json.loads(bodies.get("bands", b"[]")):
            out.append(Record(
                id=f"band:{b['id']}", kind="band", title=b["name"], summary=b["summary"], url=b["source"]["url"], status="documented",
                data={k: v for k, v in b.items() if k not in ("id", "name", "summary")},
            ))
        return out
