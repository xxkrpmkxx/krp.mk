"""Earthquakes from USGS and natural events from NASA EONET."""

import json

from ..geo import country_at, valid_point
from ..models import Record, parse_time
from .base import DAY, Connector


def quakes(body: bytes, status: str) -> list[Record]:
    out = []
    for f in json.loads(body)["features"]:
        p, (lon, lat, depth) = f["properties"], f["geometry"]["coordinates"]
        if p.get("mag") is None or p.get("type", "earthquake") != "earthquake":
            continue
        when = parse_time(p["time"])
        place = p.get("place") or "Unnamed location"
        out.append(Record(
            id=f"quake:{f['id']}", kind="quake", title=f"M {p['mag']:.1f} · {place}",
            summary=f"Magnitude {p['mag']:.1f} earthquake" + (f", {depth:.0f} km deep" if depth is not None else "") + f". {place}.",
            url=p.get("url"), lat=lat, lon=lon, precision="approximate", country=country_at(lat, lon), event_time=when,
            published=when, status=status, confidence=p.get("status"),
            data={"magnitude": p["mag"], "depth_km": depth, "tsunami": bool(p.get("tsunami")), "felt": p.get("felt"),
                  "alert": p.get("alert"), "review": p.get("status"), "network": p.get("net"), "place": place},
        ))
    return out


class Usgs(Connector):
    id = "usgs"
    name = "USGS earthquakes"
    area = "Earth"
    type = "geojson"
    description = "Earthquakes of magnitude 2.5 and up in the past week."
    coverage = "Small earthquakes are only complete near dense networks, mainly in the United States."
    homepage = "https://earthquake.usgs.gov/"
    terms_url = "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits"
    license = "US public domain"
    attribution = "U.S. Geological Survey"
    urls = {"week": "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson"}
    interval = 10 * 60
    keep_days = 60

    def parse(self, bodies):
        return quakes(bodies["week"], "observed")


class UsgsHistory(Usgs):
    id = "usgs-history"
    name = "USGS great earthquakes since 1900"
    description = "Magnitude 7.5 and up, for looking back."
    coverage = "Early magnitudes were reconstructed later from sparse records."
    urls = {"history": "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=7.5&starttime=1900-01-01&orderby=time"}
    interval = 30 * DAY
    keep_days = None

    def parse(self, bodies):
        out = quakes(bodies["history"], "historical")
        for r in out:
            # Its own ids, so a new great earthquake can be in both sources.
            r.id = "history:" + r.id
        return out


class Eonet(Connector):
    id = "eonet"
    name = "NASA EONET natural events"
    area = "Earth"
    description = "Open events: wildfires, volcanoes, severe storms, floods and sea ice."
    coverage = "Curated from selected sources. Wildfires are mostly from the United States."
    homepage = "https://eonet.gsfc.nasa.gov/"
    terms_url = "https://eonet.gsfc.nasa.gov/docs/v3"
    license = "US public domain; the linked sources keep their own terms"
    attribution = "NASA Earth Observatory Natural Event Tracker (EONET)"
    # Asked for apart, or thousands of wildfires would push out the rest.
    urls = {
        "fires": "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires&limit=250",
        "others": "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=300"
        "&category=volcanoes,severeStorms,seaLakeIce,floods,dustHaze,landslides,drought,snow,tempExtremes,waterColor",
    }
    interval = 3600
    keep_days = 365
    replace = True

    def parse(self, bodies):
        out = []
        for e in (e for body in bodies.values() for e in json.loads(body)["events"]):
            shapes = [g for g in e["geometry"] if g["type"] == "Point"]
            if not shapes:
                continue
            last = shapes[-1]
            point = valid_point(last["coordinates"][1], last["coordinates"][0])
            if not point:
                continue
            category = e["categories"][0]["title"]
            size = f", {last['magnitudeValue']:g} {last['magnitudeUnit']}" if last.get("magnitudeValue") else ""
            out.append(Record(
                id=f"eonet:{e['id']}", kind="natural", title=e["title"], summary=f"{category}{size}. {e.get('description') or ''}".strip(),
                url=(e.get("sources") or [{}])[0].get("url") or e["link"], lat=point[0], lon=point[1], precision="approximate",
                country=country_at(*point), event_time=parse_time(last["date"]), published=parse_time(last["date"]),
                status="reported", confidence="official",
                data={"category": e["categories"][0]["id"], "category_name": category, "first_seen": parse_time(shapes[0]["date"]),
                      "magnitude": last.get("magnitudeValue"), "unit": last.get("magnitudeUnit"),
                      "track": [[g["coordinates"][0], g["coordinates"][1], parse_time(g["date"])] for g in shapes[-200:]] if len(shapes) > 1 else None,
                      "links": [s["url"] for s in e.get("sources", []) if s.get("url")]},
            ))
        return out
