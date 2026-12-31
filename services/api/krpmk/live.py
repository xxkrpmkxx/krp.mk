"""What moves right now: read when somebody looks, kept in memory, never stored."""

import asyncio
import csv
import io
import math
import re
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import quote

from . import net
from .geo import by_iso, country_at
from .models import iso, now
from .places import CAMERAS, OPEN_WATERS, SOURCES, _get, distance, loads, plain, ships, trafikverket

MINUTE = 60
# Where jamming has been reported for years, and busy enough to tell. (name, latitude, longitude)
SKIES = (("The southern Baltic", 55.5, 19.5), ("The Gulf of Finland", 59.8, 26.0), ("The Barents coast", 69.8, 27.0), ("The Black Sea", 43.8, 32.0), ("The eastern Mediterranean", 34.0, 34.0), ("Iraq and the Gulf", 30.5, 47.5))
FIRES = "https://firms.modaps.eosdis.nasa.gov/api/area/csv"


def fire_rows(body: bytes) -> list[dict]:
    text = body.decode(errors="replace")
    if not text.startswith("latitude"):
        raise net.FetchError("The key was not accepted" if "key" in text[:200].lower() else "The answer has an unexpected shape")
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        # The satellite marks its own doubtful ones.
        if r["confidence"] in ("l", "low"):
            continue
        out.append({"lat": float(r["latitude"]), "lon": float(r["longitude"]), "power": float(r["frp"]), "at": iso(datetime.strptime(r["acq_date"] + r["acq_time"].zfill(4), "%Y-%m-%d%H%M").replace(tzinfo=UTC))})
    return out


async def fires(http, key: str, area: str, satellites=("VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT")) -> list[dict]:
    """Hot spots of the last 24 hours. `area` is world, or west,south,east,north."""
    answers = await asyncio.gather(*(_get(http, f"{FIRES}/{quote(key, safe='')}/{s}/{area}/2", most=40_000_000) for s in satellites))
    since = iso(datetime.now(UTC) - timedelta(hours=24))
    return [r for a in answers for r in await asyncio.to_thread(fire_rows, a) if r["at"] >= since]


def gather_fires(rows: list[dict], side: float) -> list[dict]:
    """Neighbouring hot spots as one, placed at the strongest."""
    cells: dict[tuple, dict] = {}
    for r in rows:
        c = cells.setdefault((math.floor(r["lat"] / side), math.floor(r["lon"] / side)), {"spots": 0, "total": 0.0, "power": -1.0, "at": ""})
        c["spots"] += 1
        c["total"] += r["power"]
        c["at"] = max(c["at"], r["at"])
        if r["power"] > c["power"]:
            c |= {"power": r["power"], "lat": r["lat"], "lon": r["lon"]}
    return sorted(cells.values(), key=lambda c: -c["total"])


def item(kind: str, id, title: str, lat: float, lon: float, summary: str, facts: list, *, at=None, course=None, size=None, category=None, url=None, status="observed") -> dict:
    return {"id": f"live:{kind}:{id}", "kind": kind, "title": title, "summary": summary, "lat": round(lat, 4), "lon": round(lon, 4), "precision": "approximate" if kind in ("jamming", "outage") else "exact", "country": None,
            "time": at, "size": size, "category": category, "course": course, "facts": [[a, str(b)] for a, b in facts if b not in (None, "")], "url": url, "status": status}


class Layer:
    kind = name = credit = license = homepage = how = why = ""
    every = MINUTE
    key: str | None = None        # whose key it needs, as places know it

    async def read(self, http, key, towns: list[dict]) -> list[dict]:
        raise NotImplementedError


class Aircraft(Layer):
    kind, name = "plane", "Military aircraft and emergencies"
    credit, license, homepage = "adsb.lol", "ODbL", "https://adsb.lol/"
    why = "Military flights that choose to be seen, and anyone who has set the code for an emergency."
    how = "Sent by the aircraft itself and heard by volunteers on the ground. Many military aircraft send nothing, and there are seas and countries where nobody listens. That it is military comes from a public register."

    async def read(self, http, key, towns):
        found = {}
        for path in ("mil", "sqk/7700", "sqk/7500"):
            for a in loads(await _get(http, f"https://api.adsb.lol/v2/{path}"))["ac"]:
                if "lat" in a and "lon" in a and a.get("alt_baro") != "ground":
                    found[a["hex"]] = a
        out = []
        for a in found.values():
            alarm = {"7700": "Emergency code 7700", "7500": "Code 7500, unlawful interference"}.get(a.get("squawk"))
            flight = plain(a.get("flight") or "", 12).strip() or "No call sign"
            height = round(a["alt_baro"] * 0.3048, -1) if isinstance(a.get("alt_baro"), (int, float)) else None
            out.append(item(self.kind, a["hex"], f"{flight}{f', {alarm.lower()}' if alarm else ''}", a["lat"], a["lon"], f"{'Military aircraft' if a.get('dbFlags', 0) & 1 else 'Aircraft'}{f' of type {a['t']}' if a.get('t') else ''}, as it was heard a moment ago.",
                            [("Type", a.get("desc") or a.get("t")), ("Height", f"{height:.0f} m" if height is not None else None), ("Speed", f"{a['gs'] * 1.852:.0f} km/h" if a.get("gs") is not None else None), ("Code", a.get("squawk")), ("Warning", alarm and f"{alarm}. It is sometimes set by mistake.")],
                            at=now(), course=a.get("track"), size=9 if alarm else 1, category="emergency" if alarm else "military"))
        return out


class Ships(Layer):
    kind, name = "ship", "Ships near your towns"
    credit, license, homepage = "Open Waters AIS, AISHub, Fintraffic / digitraffic.fi", "Free for non-commercial use; Finnish data CC BY 4.0", "https://openwaters.io/ais/"
    why = "What is on its way in and out of the ports you follow."
    how = "Sent by the ship itself. The destination is typed in by the crew. Private boats are left out. Not for navigation."

    async def read(self, http, key, towns):
        found = {}
        for town in towns[:12]:
            up, side = 1.1, 1.1 / max(0.05, math.cos(math.radians(town["lat"])))
            box = f"{town['lat'] - up:.3f},{max(-180, town['lon'] - side):.3f},{town['lat'] + up:.3f},{min(180, town['lon'] + side):.3f}"
            body = await _get(http, f"https://ais.openwaters.io/v1/vessels?bbox={box}&max_age=30m", headers=OPEN_WATERS, most=12_000_000)
            for s in ships(loads(body)["features"], town, reach=170, most=800):
                # The still ones are a blot in every harbour.
                if (s["knots"] or 0) >= 0.7 or s["type"] in ("Military", "Search and rescue", "Law enforcement"):
                    found[s["id"]] = s
        return [item(self.kind, s["id"], s["name"] or "Ship without a name", s["lat"], s["lon"], f"{s['type']}{f' on its way to {s['to']}' if s['to'] else ''}.", [("Type", s["type"]), ("Speed", f"{s['knots']:.0f} knots" if s["knots"] is not None else None), ("Destination", s["to"])],
                     at=s["at"], course=s["course"], size=5 if s["type"] == "Military" else 1, category=s["type"]) for s in found.values()]


class Trains(Layer):
    kind, name = "train", "Trains in Sweden"
    credit, license, homepage = "Trafikverket", "Open data", "https://data.trafikverket.se/"
    key = "trafikverket"
    why = "Every train that tells where it is, moving across the country."
    how = "Positions sent in the last ten minutes. Trams, the metro and some local trains are not among them."

    async def read(self, http, key, towns):
        found = await trafikverket(http, key, 'objecttype="TrainPosition" namespace="järnväg.trafikinfo" schemaversion="1.1"', '<FILTER><GT name="TimeStamp" value="$dateadd(-0.00:10:00)"/><EQ name="Status.Active" value="true"/></FILTER>', 2000)
        latest = {}
        for t in sorted(found, key=lambda t: t["TimeStamp"]):
            latest[str(t["Train"].get("AdvertisedTrainNumber") or t["Train"]["OperationalTrainNumber"])] = t
        out = []
        for number, t in latest.items():
            m = re.search(r"\(([\d.]+) ([\d.]+)", t["Position"]["WGS84"])
            speed = t["Speed"] if t.get("Speed", -1) >= 0 else None
            out.append(item(self.kind, number, f"Train {number}", float(m[2]), float(m[1]), "Where the train said it was.", [("Speed", f"{speed} km/h" if speed is not None else None)], at=iso(datetime.fromisoformat(t["TimeStamp"])), course=t.get("Bearing"), size=1))
        return out


class Jamming(Layer):
    kind, name = "jamming", "GPS trouble"
    credit, license, homepage = "Worked out here from adsb.lol", "ODbL", "https://adsb.lol/"
    every = 10 * MINUTE
    why = "Aircraft say how well they know their own position. Where many at once don't, something is disturbing GPS."
    how = "Worked out from aircraft heard in the last 12 hours while this has been running, in squares of about 200 km. Only six regions are looked at, and only squares with at least four aircraft are shown. It can't say who disturbs, or why, and a faulty receiver looks the same."

    def __init__(self):
        self.heard: dict[tuple, dict[str, tuple[float, bool]]] = {}

    @staticmethod
    def lost(a: dict) -> bool | None:
        """Whether an aircraft doubts its position. None when it says nothing about it."""
        if a.get("alt_baro") in (None, "ground") or not str(a.get("type", "")).startswith("adsb") or a.get("version", 0) < 1 or a.get("nac_p") is None:
            return None
        return a["nac_p"] < 5 or a.get("nic", 8) < 5

    async def read(self, http, key, towns):
        for i, (_, lat, lon) in enumerate(SKIES):
            if i:
                await asyncio.sleep(1)
            for a in loads(await _get(http, f"https://api.adsb.lol/v2/point/{lat}/{lon}/250"))["ac"]:
                lost = self.lost(a)
                spot = (a.get("lat", (a.get("lastPosition") or {}).get("lat")), a.get("lon", (a.get("lastPosition") or {}).get("lon")))
                if lost is not None and None not in spot:
                    cell = self.heard.setdefault((math.floor(spot[0] / 2), math.floor(spot[1] / 3)), {})
                    cell[a["hex"]] = (time.time(), lost or cell.get(a["hex"], (0, False))[1])
        return self.squares()

    def squares(self) -> list[dict]:
        out = []
        for (y, x), heard in self.heard.items():
            for h in [h for h, (at, _) in heard.items() if at < time.time() - 12 * 3600]:
                del heard[h]
            bad, all = sum(lost for _, lost in heard.values()), len(heard)
            if all < 4 or bad < 2 or bad / all < 0.1:
                continue
            lat, lon = y * 2 + 1, x * 3 + 1.5
            region = min(SKIES, key=lambda s: distance(lat, lon, s[1], s[2]))[0]
            out.append(item(self.kind, f"{y}:{x}", f"{bad} of {all} aircraft lost GPS", lat, lon, f"{region}. {round(bad / all * 100)} percent of the aircraft heard here in the last 12 hours have doubted their own position.", [("Aircraft heard", all), ("With poor GPS", bad)], at=now(), size=bad / all * 10, status="calculated"))
        return out


class Outages(Layer):
    kind, name = "outage", "Internet outages"
    credit, license, homepage = "IODA, Georgia Institute of Technology", "Shown with credit; see their terms", "https://ioda.inetintel.cc.gatech.edu/"
    every = 20 * MINUTE
    why = "When a whole country's internet drops, there is usually a reason: a cable, the power, or somebody who wanted it."
    how = "IODA watches countries in several ways: routes, answers to small probes, and stray traffic. Shown here are those where at least two of them have dropped in the last 24 hours. One alone is often a fault in the measuring. A drop says nothing about the reason."
    measures = {"bgp": "Routes to its networks", "ping-slash24": "Answers from its computers", "merit-nt": "Stray traffic from it", "gtr": "Google traffic", "gtr-norm": "Google traffic"}

    async def read(self, http, key, towns):
        end = int(time.time())
        found = loads(await _get(http, f"https://api.ioda.inetintel.cc.gatech.edu/v2/outages/events?from={end - 86400}&until={end}&limit=400&entityType=country"))["data"]
        lands: dict[str, dict] = {}
        for e in found:
            iso2, until = e["location"].split("/")[-1], e["start"] + e["duration"]
            if until < end - 86400 or e["duration"] > 14 * 86400:
                continue
            land = lands.setdefault(iso2, {"how": {}, "start": end, "until": 0, "now": False})
            going = until > end - 3 * 3600
            land["how"][self.measures.get(e["datasource"], e["datasource"])] = going or land["how"].get(self.measures.get(e["datasource"], e["datasource"]), False)
            land |= {"start": min(land["start"], e["start"]), "until": max(land["until"], until), "now": land["now"] or going}
        out = []
        for iso2, land in lands.items():
            country = by_iso().get(iso2)
            if not country or len(land["how"]) < 2:
                continue
            began, ended = (iso(datetime.fromtimestamp(t, UTC)) for t in (land["start"], land["until"]))
            out.append(item(self.kind, iso2, f"Internet trouble in {country['name']}", country["label"][1], country["label"][0], f"{len(land['how'])} of IODA's measurements {'are down' if land['now'] else 'dropped and came back'}.",
                            [*((k, "Down" if v else "Dropped, back again") for k, v in land["how"].items()), ("Until", None if land["now"] else ended.replace("T", " ").replace("Z", " UTC"))],
                            at=began, size=len(land["how"]) * 2 + land["now"], url=f"https://ioda.inetintel.cc.gatech.edu/country/{iso2}", status="reported") | {"country": iso2, "precision": "country"})
        return out


class Fires(Layer):
    kind, name = "fire", "Fires from space"
    credit, license, homepage = "NASA FIRMS (LANCE), VIIRS on NOAA-20 and NOAA-21", "Free to use with credit", "https://firms.modaps.eosdis.nasa.gov/"
    key, every = "firms", 60 * MINUTE
    why = "Heat strong enough to be seen from 800 km up."
    how = "Satellites that pass a few times a day measure heat. It is not always a wildfire: farmers burning fields, gas flares, steelworks and volcanoes look the same. Clouds hide fires. The 700 strongest areas of the last 24 hours are shown."

    async def read(self, http, key, towns):
        found = (await asyncio.to_thread(gather_fires, await fires(http, key, "world"), 0.5))[:700]
        return [item(self.kind, f"{f['lat']}:{f['lon']}", "Strong heat seen from space", f["lat"], f["lon"], f"{f['spots']} hot {'spot' if f['spots'] == 1 else 'spots'} close together in the last 24 hours.",
                     [("Heat given off", f"{f['total']:.0f} MW together"), ("Hot spots", f["spots"])], at=f["at"], size=min(10, f["total"] / 200), url=f"https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@{f['lon']},{f['lat']},9.0z") for f in found]


LAYERS: dict[str, Layer] = {s.kind: s for s in (Aircraft(), Ships(), Trains(), Jamming(), Outages(), Fires())}


class Live:
    def __init__(self, places):
        self.places = places
        self._kept: dict[str, dict] = {}
        self._locks = {k: asyncio.Lock() for k in LAYERS}

    def describe(self) -> list[dict]:
        asks = {**SOURCES, **CAMERAS}
        return [{"kind": k, "name": s.name, "id": s.key, "needs_key": asks[s.key].key if s.key else None, "key_help": asks[s.key].key_help if s.key else "", "homepage": s.homepage, "has_key": bool(s.key and self.places.key(s.key)), "read": self._kept.get(k, {}).get("read"), "error": self._kept.get(k, {}).get("error"), "count": len(self._kept.get(k, {}).get("items", []))} for k, s in LAYERS.items()]

    async def layer(self, kind: str) -> list[dict]:
        s = LAYERS[kind]
        key = self.places.key(s.key) if s.key else None
        if s.key and not key:
            return []
        towns = [t for t in self.places.all()]
        # Another town, or another key, is another question.
        about = (key, tuple(t["id"] for t in towns) if kind == "ship" else None)
        async with self._locks[kind]:
            kept = self._kept.get(kind)
            if kept and kept["about"] == about and time.monotonic() < kept["due"]:
                return kept["items"]
            old = kept if kept and kept["about"] == about else {"items": [], "read": None, "fails": 0}
            try:
                async with net.client() as http:
                    items = await s.read(http, key, towns)
                new = {"items": items, "read": now(), "error": None, "fails": 0, "due": time.monotonic() + s.every}
            except (net.FetchError, KeyError, ValueError, TypeError, AttributeError, IndexError) as problem:
                fails = old["fails"] + 1
                error = str(problem) if isinstance(problem, net.FetchError) else f"The answer has an unexpected shape ({type(problem).__name__})"
                # What moves is soon wrong, so old positions are not kept up for long.
                stale = [] if fails > 5 else old["items"]
                new = {"items": stale, "read": old["read"], "error": error, "fails": fails, "due": time.monotonic() + max(getattr(problem, "retry_after", None) or 0, min(30 * MINUTE, s.every * 2 ** min(fails, 5)))}
            self._kept[kind] = new | {"about": about}
            return new["items"]

    def find(self, id: str) -> dict | None:
        """One thing in the shape everything else has, for the panel about it."""
        kind = id.split(":")[1] if id.count(":") >= 2 else ""
        kept = self._kept.get(kind)
        i = next((i for i in kept["items"] if i["id"] == id), None) if kept else None
        if not i:
            return None
        s = LAYERS[kind]
        land = i["country"] or country_at(i["lat"], i["lon"])
        return {**{k: i[k] for k in ("id", "kind", "title", "summary", "lat", "lon", "precision", "status", "url")}, "country": land, "country_name": (by_iso().get(land) or {}).get("name"), "source": f"live-{kind}", "source_name": s.name, "event_time": i["time"], "published": None,
                "fetched": kept["read"], "updated": kept["read"], "confidence": None, "classification": "public", "data": {"facts": i["facts"]}, "why": s.why, "how": s.how, "score": 0,
                "provenance": [{"id": f"live-{kind}", "name": s.name, "license": s.license, "attribution": s.credit, "homepage": s.homepage, "terms_url": s.homepage}], "revisions": [], "saved_in": []}
