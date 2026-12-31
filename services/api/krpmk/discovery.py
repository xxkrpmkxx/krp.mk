"""The stream of things worth seeing, and the threads between them."""

import json
import random
import re
from datetime import UTC, date, datetime, timedelta

from .db import Database, entity
from .insights import age_days, country_name, how, why

# How much each kind may take of the stream, so no single one floods it.
SHARE = {"satellite": 5, "signal": 4, "incident": 4, "quake": 3, "natural": 3, "cve": 3, "station": 4, "advisory": 3,
         "spaceweather": 1, "band": 2, "news": 1, "item": 3}
QUALITY = {"official": 1.0, "verified": 1.0, "reviewed": 1.0, "automatic": 0.85, "community": 0.75, "unverified": 0.45, None: 0.8}

COLLECTIONS = [
    {"id": "shortwave-mysteries", "title": "Shortwave mysteries", "text": "Buzzers, numbers and markers. Facts first, theories labelled.",
     "sql": "kind='signal' AND json_extract(data,'$.signal_kind') IN ('number-station','military-marker','historic')"},
    {"id": "weather-satellites", "title": "Weather satellites", "text": "The ones watching the clouds.",
     "sql": "kind='satellite' AND json_extract(data,'$.category')='weather' AND json_extract(data,'$.has_elements')=1"},
    {"id": "still-calling", "title": "Old and still calling", "text": "Launched before 2000, with a transmitter listed as active.",
     "sql": "kind='satellite' AND event_time < '2000' AND json_extract(data,'$.has_elements')=1 AND json_extract(data,'$.transmitters[0].status')='active'"},
    {"id": "ransomware-history", "title": "Ransomware history", "text": "Documented incidents and what they led to.",
     "sql": "kind='incident' AND json_extract(data,'$.type')='ransomware'"},
    {"id": "supply-chain", "title": "Through the supplier", "text": "When the way in was somebody else's software.",
     "sql": "kind='incident' AND (json_extract(data,'$.type')='supply-chain' OR data LIKE '%T1195%')"},
    {"id": "exact-time", "title": "The keepers of time", "text": "Transmitters that tell clocks what time it is.",
     "sql": "kind='signal' AND json_extract(data,'$.signal_kind')='time-signal'"},
    {"id": "old-holes", "title": "Old holes, new attacks", "text": "Flaws CISA listed as exploited five years or more after they were numbered.",
     "sql": "kind='cve' AND CAST(substr(published,1,4) AS INT) - CAST(substr(id,9,4) AS INT) >= 5"},
    {"id": "great-quakes", "title": "The greatest earthquakes", "text": "Magnitude 8.5 and up since 1900.",
     "sql": "kind='quake' AND source='usgs-history' AND json_extract(data,'$.magnitude')>=8.5"},
    {"id": "space-stations", "title": "Space stations", "text": "With the craft visiting them and what they have released.",
     "sql": "kind='satellite' AND json_extract(data,'$.category')='stations'"},
    {"id": "radio-craft", "title": "How radio works", "text": "Bands, and what lives in them.", "sql": "kind='band'"},
]


def shown(e: dict) -> bool:
    return e["kind"] != "item" or "discover" in e["data"].get("views", [])


def card(e: dict) -> dict:
    text, score = why(e)
    data = {k: v for k, v in e["data"].items() if k not in ("transmitters", "series", "track", "known_at")}
    if e["kind"] == "satellite":
        data["active_transmitters"] = sum(t["status"] == "active" for t in e["data"]["transmitters"])
    return e | {"data": data, "why": text, "how": how(e), "score": score, "country_name": country_name(e["country"])}


class Discovery:
    def __init__(self, db: Database):
        self.db = db

    def _rows(self, where: str, args=(), order="", limit=400) -> list[dict]:
        return [entity(r) for r in self.db.all(f"SELECT * FROM entity WHERE {where} {order} LIMIT {int(limit)}", args)]

    def stream(self, seed: int, offset: int, limit: int) -> list[dict]:
        """Ranked by relevance, newness and source, dealt out so the kinds alternate.

        The seed fixes the order, so scrolling never repeats or skips a card.
        """
        rng = random.Random(seed)
        month = (datetime.now(UTC) - timedelta(days=30)).isoformat()
        piles: dict[str, list] = {}
        for kind in SHARE:
            if kind == "satellite":
                # Fleets of thousands would drown everything else.
                rows = self._rows("kind='satellite' AND json_extract(data,'$.has_elements')=1 AND title NOT LIKE 'STARLINK%' AND title NOT LIKE 'ONEWEB%' AND "
                                  "(json_extract(data,'$.transmitters[0].status')='active' OR json_extract(data,'$.category') NOT IN ('other','communications') OR json_extract(data,'$.orbit')='HEO')", limit=3000)
            elif kind == "cve":
                rows = self._rows("kind='cve'", order="ORDER BY published DESC", limit=150)
            elif kind == "quake":
                rows = self._rows("kind='quake' AND source='usgs'", order="ORDER BY json_extract(data,'$.magnitude') DESC", limit=60)
            elif kind in ("advisory", "news", "spaceweather"):
                rows = self._rows(f"kind='{kind}' AND published > ?", (month,), "ORDER BY published DESC", 60)
            elif kind == "station":
                rows = self._rows("kind='station'", order="ORDER BY title", limit=6000)
            else:
                rows = self._rows(f"kind='{kind}'")
            scored = []
            for e in filter(shown, rows):
                _, interest = why(e)
                days = age_days(e) if kind not in ("satellite", "incident", "signal", "band", "station") else None
                fresh = 0.35 * 0.5 ** (max(days, 0) / 4) if days is not None else 0
                scored.append((interest * QUALITY.get(e["confidence"], 0.8) + fresh + rng.random() * 0.35, e["id"], e))
            piles[kind] = [e for _, _, e in sorted(scored, key=lambda s: s[:2], reverse=True)]
        out: list[dict] = []
        taken = dict.fromkeys(piles, 0)
        last: list[str] = []
        while len(out) < offset + limit and any(piles.values()):
            # The kind furthest behind its share goes next, but never the same three times close together.
            left = [k for k in piles if piles[k]]
            choices = [k for k in left if k not in last[-2:]] or left
            kind = min(choices, key=lambda k: (taken[k] + 0.5 + rng.random() * 0.8) / SHARE[k])
            out.append(piles[kind].pop(0))
            taken[kind] += 1
            last.append(kind)
        return [card(e) for e in out[offset:]]

    def latest(self, offset: int, limit: int) -> list[dict]:
        rows = self.db.all(
            "SELECT * FROM entity WHERE kind IN ('advisory','cve','news','quake','natural','spaceweather','item') AND source!='usgs-history' "
            "AND COALESCE(published,event_time) IS NOT NULL ORDER BY COALESCE(published,event_time) DESC, id LIMIT ? OFFSET ?", (limit, offset))
        return [card(e) for e in map(entity, rows) if shown(e)]

    def surprise(self, avoid: list[str]) -> dict | None:
        """A real object, chosen so that kind is drawn first and rare kinds get a chance."""
        recent = {i.split(":")[0] for i in avoid[-3:]}
        kinds = [k for k in SHARE if k not in ("news", "spaceweather")]
        random.shuffle(kinds)
        prefix = {"satellite": "sat"}
        kinds.sort(key=lambda k: prefix.get(k, k) in recent)
        for kind in kinds:
            extra = " AND json_extract(data,'$.has_elements')=1 AND title NOT LIKE 'STARLINK%'" if kind == "satellite" else ""
            rows = self._rows(f"kind=?{extra}", (kind,), "ORDER BY random()", 12)
            rows = [e for e in rows if e["id"] not in avoid and shown(e)]
            if rows:
                return card(max(rows, key=lambda e: why(e)[1]))
        return None

    def today(self, day: date | None = None) -> list[dict]:
        """What the sources date to this day of the year, oldest first."""
        day = day or datetime.now(UTC).date()
        rows = self._rows(
            "kind IN ('satellite','quake','incident') AND source!='usgs' AND substr(event_time,6,5)=? AND substr(event_time,1,4)<?",
            (day.strftime("%m-%d"), str(day.year)), "ORDER BY event_time", 60)
        out = []
        for e in rows:
            c = card(e)
            years = day.year - int(e["event_time"][:4])
            what = {"satellite": "was launched", "quake": "struck", "incident": "began"}[e["kind"]]
            c["anniversary"] = f"{years} year{'s' if years != 1 else ''} ago today it {what}."
            out.append(c)
        return out

    def tour(self) -> list[dict]:
        """A trip round the world: one stop per region, west to east."""
        stops: dict[int, tuple[float, dict]] = {}
        rows = self._rows("lat IS NOT NULL AND kind IN ('quake','natural','signal','incident','station') AND source!='usgs-history'", order="ORDER BY random()", limit=2500)
        used: dict[str, int] = {}
        for e in sorted(rows, key=lambda e: -why(e)[1]):
            slot = int((e["lon"] + 180) // 36)
            if slot not in stops and used.get(e["kind"], 0) < 3:
                used[e["kind"]] = used.get(e["kind"], 0) + 1
                stops[slot] = (e["lon"], e)
        return [card(e) for _, e in sorted(stops.values(), key=lambda s: s[0])]

    def collections(self) -> list[dict]:
        out = []
        for c in COLLECTIONS:
            n = self.db.one(f"SELECT COUNT(*) AS n FROM entity WHERE {c['sql']}")["n"]
            if n:
                out.append({"id": c["id"], "title": c["title"], "text": c["text"], "count": n, "curated": True})
        return out

    def collection(self, id: str) -> dict | None:
        for c in COLLECTIONS:
            if c["id"] == id:
                return {"id": id, "title": c["title"], "text": c["text"], "curated": True,
                        "items": [card(e) for e in self._rows(c["sql"], order="ORDER BY COALESCE(event_time,published,title)", limit=200)]}
        return None

    # Follow the thread

    def related(self, e: dict) -> list[dict]:
        """Groups of links from one thing to others, each saying what the connection is."""
        d, kind, me = e["data"], e["kind"], e["id"]
        groups: list[dict] = []

        def add(reason: str, rows: list[dict]):
            seen = {me} | {i["id"] for g in groups for i in g["items"]}
            items = [{k: r[k] for k in ("id", "kind", "title", "summary", "status", "country", "lat", "lon")} for r in rows if r["id"] not in seen][:6]
            if items:
                groups.append({"reason": reason, "items": items})

        if kind == "satellite":
            if d["designator"]:
                launch = d["designator"][:8]
                add("Catalogued under the same launch", self._rows("kind='satellite' AND json_extract(data,'$.designator') LIKE ?", (launch + "%",)))
            if d["operator"]:
                add(f"Also run by {d['operator']}", self._rows("kind='satellite' AND json_extract(data,'$.operator')=?", (d["operator"],), "ORDER BY json_extract(data,'$.has_elements') DESC, event_time DESC"))
            lows = [t["low"] for t in d["transmitters"]]
            if lows:
                add("Its frequency is in this band", self._bands(lows[0]))
                add("Documented signals nearby on the dial", self._signals(lows[0]))
                add("Also heard close to this frequency", self._rows(
                    "kind='satellite' AND id!=? AND json_extract(data,'$.has_elements')=1 AND json_extract(data,'$.transmitters[0].status')='active' AND abs(json_extract(data,'$.transmitters[0].low')-?)<50000",
                    (me, lows[0]), "ORDER BY random()", 6))
            add("About this satellite", self._rows("kind='signal' AND json_extract(data,'$.norad_id')=?", (d["norad"],)))
        elif kind in ("cve", "advisory", "incident", "news", "item"):
            cves = d.get("cves") or []
            for cve in cves[:6]:
                add(f"The vulnerability {cve}", self._rows("id=?", (f"cve:{cve}",)))
                add(f"Also about {cve}", self._rows("kind IN ('advisory','incident') AND id!=? AND data LIKE ?", (me, f'%"{cve}"%'), "ORDER BY COALESCE(event_time,published) DESC"))
            if kind == "cve":
                add(f"More exploited flaws in {d['vendor']}", self._rows("kind='cve' AND json_extract(data,'$.vendor')=?", (d["vendor"],), "ORDER BY published DESC", 7))
                add(f"Warnings that mention {d['vendor']}", self._rows("kind='advisory' AND title LIKE ?", (f"%{d['vendor']}%",), "ORDER BY published DESC", 6))
            if kind == "incident":
                add("Hit the same way", self._techniques(e))
                add(f"Also in {d.get('sector')}", self._rows("kind='incident' AND json_extract(data,'$.sector')=?", (d.get("sector"),)))
                add(f"The same kind: {str(d.get('type')).replace('-', ' ')}", self._rows("kind='incident' AND json_extract(data,'$.type')=?", (d.get("type"),)))
            if kind in ("advisory", "news", "item"):
                names = {r["v"] for r in self.db.all("SELECT DISTINCT json_extract(data,'$.vendor') AS v FROM entity WHERE kind='cve'")}
                for vendor in sorted(n for n in names if len(n) > 3 and re.search(rf"\b{re.escape(n)}\b", e["title"]))[:2]:
                    add(f"Exploited flaws in {vendor}", self._rows("kind='cve' AND json_extract(data,'$.vendor')=?", (vendor,), "ORDER BY published DESC", 6))
        elif kind == "quake":
            add("Close by, this century and last", self._near(e, "kind='quake' AND source='usgs-history'", 6))
            add("Close by, this week", self._near(e, "kind='quake' AND source='usgs'", 4))
            add("Natural events near here", self._near(e, "kind='natural'", 6))
        elif kind == "natural":
            add("More of the same kind", self._rows("kind='natural' AND json_extract(data,'$.category')=?", (d["category"],), "ORDER BY event_time DESC"))
            add("Earthquakes near here", self._near(e, "kind='quake'", 4))
        elif kind == "signal":
            f = (d.get("frequencies_hz") or [None])[0]
            if d.get("norad_id"):
                add("Where it is now", self._rows("id=?", (f"sat:{d['norad_id']}",)))
            if f:
                add("It lives in this band", self._bands(f))
                add("Nearby on the dial", self._signals(f))
            add("The same kind", self._rows("kind='signal' AND json_extract(data,'$.signal_kind')=?", (d["signal_kind"],)))
        elif kind == "band":
            middle = (d["low_hz"] + d["high_hz"]) / 2
            inside = [s for s in self._rows("kind='signal'") if any(d["low_hz"] <= f <= d["high_hz"] for f in s["data"].get("frequencies_hz") or [])]
            add("Documented signals in this band", inside)
            add("Satellites with a transmitter here", self._rows(
                "kind='satellite' AND json_extract(data,'$.has_elements')=1 AND EXISTS (SELECT 1 FROM json_each(data,'$.transmitters') t WHERE json_extract(t.value,'$.low') BETWEEN ? AND ? AND json_extract(t.value,'$.status')='active')",
                (d["low_hz"], d["high_hz"]), "ORDER BY random()", 6))
            bands = self._rows("kind='band'")
            add("Next to it", sorted(bands, key=lambda b: abs(b["data"]["low_hz"] - middle))[:5])
        elif kind == "station":
            for tag in d["tags"][:2]:
                add(f"Also plays “{tag}”", self._rows("kind='station' AND EXISTS (SELECT 1 FROM json_each(data,'$.tags') t WHERE t.value=?)", (tag,), "ORDER BY random()", 6))
            add("Near here", self._near(e, "kind='station'", 1.5))
        elif kind == "spaceweather":
            add("What the magnetic field and the Sun do to radio", self._rows("kind='signal' AND json_extract(data,'$.signal_kind') IN ('natural','time-signal')"))
            add("More from the Sun", self._rows("kind='spaceweather'", order="ORDER BY published DESC", limit=6))
        if e["country"] and kind != "band":
            name = country_name(e["country"])
            others = {"incident": "station", "station": "signal"}.get(kind)
            for other in [others] if others else ["station", "signal"]:
                order = "ORDER BY random()"
                add(f"{'Radio' if other == 'station' else 'Signals'} from {name}", self._rows("kind=? AND country=?", (other, e["country"]), order, 5))
            if kind != "incident":
                add(f"Documented incidents in {name}", self._rows("kind='incident' AND country=?", (e["country"],)))
        return groups

    def _bands(self, hz) -> list[dict]:
        return self._rows("kind='band' AND json_extract(data,'$.low_hz')<=? AND json_extract(data,'$.high_hz')>=?", (hz, hz))

    def _signals(self, hz) -> list[dict]:
        rows = self._rows("kind='signal'")
        near = [(min(abs(f - hz) for f in s["data"]["frequencies_hz"]), s) for s in rows if s["data"].get("frequencies_hz")]
        return [s for gap, s in sorted(near, key=lambda n: n[0]) if gap <= hz * 0.06][:6]

    def _techniques(self, e: dict) -> list[dict]:
        mine = {t["id"].split(".")[0] for t in e["data"].get("attack_techniques") or []}
        return [i for i in self._rows("kind='incident'") if mine & {t["id"].split(".")[0] for t in i["data"].get("attack_techniques") or []}]

    def _near(self, e: dict, where: str, degrees: float) -> list[dict]:
        if e["lat"] is None:
            return []
        rows = self._rows(f"{where} AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?",
                          (e["lat"] - degrees, e["lat"] + degrees, e["lon"] - degrees, e["lon"] + degrees))
        return sorted(rows, key=lambda r: (r["lat"] - e["lat"]) ** 2 + (r["lon"] - e["lon"]) ** 2)


def as_json(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
