"""Satellites from CelesTrak and SatNOGS, and space weather from NOAA."""

import json
import re

from ..models import Record, parse_time
from .base import DAY, HOUR, Connector

_GP = "https://celestrak.org/NORAD/elements/gp.php?GROUP={}&FORMAT=json"


class _Celestrak(Connector):
    area = "Space"
    raw = True
    homepage = "https://celestrak.org/"
    terms_url = "https://celestrak.org/usage-policy.php"
    license = "Public data; CelesTrak's usage policy applies"
    attribution = "Orbital elements: CelesTrak, from US Space Force catalog data"

    def parse(self, bodies):
        for key, body in bodies.items():
            rows = json.loads(body)
            if not isinstance(rows, list) or not rows or "NORAD_CAT_ID" not in rows[0]:
                raise ValueError(f"{key} is not a list of orbital elements")
        return []


class CelestrakElements(_Celestrak):
    id = "celestrak"
    name = "CelesTrak active satellites"
    description = "Published orbital elements for active satellites. Positions are computed from these on your computer."
    coverage = "Catalogued, unclassified objects only. Classified and lost satellites are missing."
    urls = {"active": _GP.format("active")}
    # CelesTrak updates every two hours and asks that nobody fetches more often than they need.
    interval = 8 * HOUR


class CelestrakGroups(_Celestrak):
    id = "celestrak-groups"
    name = "CelesTrak categories"
    description = "Which satellites CelesTrak files under stations, navigation, weather, science, amateur radio and so on."
    coverage = "A satellite in no group is shown as uncategorised."
    urls = {g: _GP.format(g) for g in ("stations", "gnss", "weather", "resource", "science", "amateur", "geo")}
    interval = 2 * DAY


class CelestrakDebris(_Celestrak):
    id = "celestrak-debris"
    name = "CelesTrak debris clouds"
    description = "Tracked fragments from four well-known break-ups: Fengyun-1C, Cosmos 2251, Iridium 33 and Cosmos 1408."
    coverage = "Only fragments large enough to track, roughly 10 cm and up."
    urls = {g: _GP.format(g) for g in ("fengyun-1c-debris", "cosmos-2251-debris", "iridium-33-debris", "cosmos-1408-debris")}
    interval = DAY
    enabled = False


class _Satnogs(Connector):
    area = "Space"
    raw = True
    homepage = "https://db.satnogs.org/"
    terms_url = "https://docs.satnogs.org/projects/satnogs-db/en/latest/api.html"
    license = "CC BY-SA 4.0"
    attribution = "Satellite and transmitter data: SatNOGS DB contributors, Libre Space Foundation (CC BY-SA)"
    interval = DAY
    max_bytes = 40_000_000

    def parse(self, bodies):
        for body in bodies.values():
            if not isinstance(json.loads(body), list):
                raise ValueError("SatNOGS answered with something other than a list")
        return []


class SatnogsSatellites(_Satnogs):
    id = "satnogs-satellites"
    name = "SatNOGS satellites"
    description = "Community-kept facts: launch date, operator, country, website and status."
    coverage = "Mostly satellites of interest to radio amateurs, not the whole catalog."
    urls = {"satellites": "https://db.satnogs.org/api/satellites/?format=json"}


class SatnogsTransmitters(_Satnogs):
    id = "satnogs-transmitters"
    name = "SatNOGS transmitters"
    description = "Documented downlink frequencies and modes."
    coverage = "A documented frequency does not mean the satellite is transmitting now."
    urls = {"transmitters": "https://db.satnogs.org/api/transmitters/?format=json"}


CATEGORIES = {
    "stations": "Space stations", "navigation": "Navigation", "weather": "Weather", "earth": "Earth observation",
    "science": "Science", "amateur": "Amateur radio", "communications": "Communications", "debris": "Debris",
    "other": "Uncategorised",
}
_GROUP = {"stations": "stations", "gnss": "navigation", "weather": "weather", "science": "science", "amateur": "amateur", "resource": "earth", "geo": "geo"}
# Fleets whose purpose is public and whose names give them away.
_COMMS = re.compile(r"^(STARLINK|ONEWEB|IRIDIUM|GLOBALSTAR|ORBCOMM|KUIPER|LEO-|QIANFAN|HULIANWANG|INTELSAT|SES-|EUTELSAT|GONETS|O3B|INMARSAT|ASTRA |TDRS|VIASAT)")

EARTH_RADIUS = 6378.137
MU = 398600.4418


def orbit(gp: dict) -> dict:
    """Period, height and class of orbit, from the published elements."""
    from math import pi

    n = float(gp["MEAN_MOTION"])
    e = float(gp["ECCENTRICITY"])
    period = 1440 / n
    a = (MU / (n * 2 * pi / 86400) ** 2) ** (1 / 3)
    perigee = a * (1 - e) - EARTH_RADIUS
    apogee = a * (1 + e) - EARTH_RADIUS
    if e > 0.25:
        kind = "HEO"
    elif apogee < 2000:
        kind = "LEO"
    elif 1400 < period < 1480:
        kind = "GEO"
    else:
        kind = "MEO"
    return {"period_min": round(period, 1), "perigee_km": round(perigee), "apogee_km": round(apogee), "orbit": kind,
            "inclination": round(float(gp["INCLINATION"]), 2), "eccentricity": round(e, 5)}


def _useful(value):
    """SatNOGS writes "None" and "" where it doesn't know."""
    return value if value not in ("", "None", None) else None


def build_satellites(raw: dict[str, dict[str, bytes]]) -> tuple[list[Record], list[list]]:
    """One record per satellite from all the sources, and the elements to draw them from."""
    gps: dict[int, dict] = {}
    category: dict[int, str] = {}
    geo_group: set[int] = set()
    for body in raw.get("celestrak", {}).values():
        for g in json.loads(body):
            gps[int(g["NORAD_CAT_ID"])] = g
    for group, body in raw.get("celestrak-groups", {}).items():
        for g in json.loads(body):
            number = int(g["NORAD_CAT_ID"])
            gps.setdefault(number, g)
            if _GROUP[group] == "geo":
                geo_group.add(number)
            elif category.get(number) != "stations":
                category[number] = _GROUP[group]
    for body in raw.get("celestrak-debris", {}).values():
        for g in json.loads(body):
            gps[int(g["NORAD_CAT_ID"])] = g
            category[int(g["NORAD_CAT_ID"])] = "debris"

    facts: dict[int, dict] = {}
    for body in raw.get("satnogs-satellites", {}).values():
        for s in json.loads(body):
            if s.get("norad_cat_id"):
                facts[int(s["norad_cat_id"])] = s
    radios: dict[int, list] = {}
    for body in raw.get("satnogs-transmitters", {}).values():
        for t in json.loads(body):
            # Only services anyone may listen to are of use here, and downlinks only.
            if t.get("norad_cat_id") and t.get("downlink_low"):
                radios.setdefault(int(t["norad_cat_id"]), []).append({
                    "description": t.get("description") or "Transmitter", "low": t["downlink_low"], "high": t.get("downlink_high"),
                    "mode": t.get("mode"), "baud": t.get("baud"), "status": t.get("status"), "service": _useful(t.get("service")),
                    "updated": parse_time(t.get("updated")), "citation": _useful(t.get("citation")),
                    "unconfirmed": bool(t.get("unconfirmed")),
                })

    records, elements = [], []
    for number in sorted(set(gps) | set(facts)):
        gp, fact = gps.get(number), facts.get(number, {})
        name = (gp or {}).get("OBJECT_NAME") or fact.get("name") or f"Object {number}"
        kind = category.get(number) or ("communications" if number in geo_group or _COMMS.match(name) else "other")
        links = [u for u in (_useful(fact.get("website")),) if u and u.startswith("http")]
        launched = parse_time(_useful(fact.get("launched")))
        transmitters = sorted(radios.get(number, []), key=lambda t: (t["status"] != "active", t["low"]))
        data = {
            "norad": number, "category": kind, "category_name": CATEGORIES[kind],
            "designator": (gp or {}).get("OBJECT_ID"), "names": _useful(fact.get("names")),
            "operator": _useful(fact.get("operator")), "countries": _useful(fact.get("countries")),
            "launched": launched[:10] if launched else None, "decayed": (parse_time(fact.get("decayed")) or "")[:10] or None,
            "catalog_status": _useful(fact.get("status")), "website": links[0] if links else None,
            "transmitters": transmitters, "has_elements": gp is not None,
            "sources": [s for s, there in (("celestrak", gp), ("satnogs-satellites", fact), ("satnogs-transmitters", transmitters)) if there],
        }
        summary = f"{CATEGORIES[kind]} satellite" if kind not in ("other", "stations", "debris") else {"other": "Catalogued satellite", "stations": "Space station, or a craft at or from one", "debris": "Tracked piece of debris"}[kind]
        if gp:
            data |= orbit(gp) | {"epoch": parse_time(gp["EPOCH"])}
            summary += f" in {data['orbit']}, " + f"{data['perigee_km']:,}–{data['apogee_km']:,} km up".replace(",", " ")
            # Only what the propagator needs: there are thousands of these to send.
            elements.append([number, name, kind, data["orbit"], int(any(t["status"] == "active" for t in transmitters)), gp["EPOCH"],
                             *(gp[k] for k in ("MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE", "ARG_OF_PERICENTER",
                                               "MEAN_ANOMALY", "BSTAR", "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT"))])
        elif data["decayed"] or fact.get("status") == "re-entered":
            summary += ", since re-entered"
        else:
            summary += ", with no current orbit published"
        countries = data["countries"]
        records.append(Record(
            id=f"sat:{number}", kind="satellite", title=name, summary=summary + ".",
            url=f"https://db.satnogs.org/satellite/{fact['sat_id']}" if fact.get("sat_id") else f"https://celestrak.org/NORAD/elements/gp.php?CATNR={number}&FORMAT=json-pretty",
            country=countries if countries and len(countries) == 2 else None,
            event_time=data["launched"], status="calculated" if gp else "historical", data=data,
        ))
    return records, elements


class SpaceWeather(Connector):
    id = "swpc"
    name = "NOAA space weather"
    area = "Space"
    description = "The planetary K index and the alerts, watches and warnings NOAA issues."
    coverage = "The K index is a three-hour planetary average, not a local reading."
    homepage = "https://www.swpc.noaa.gov/"
    terms_url = "https://www.weather.gov/disclaimer"
    license = "US public domain"
    attribution = "NOAA Space Weather Prediction Center"
    urls = {
        "kp": "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json",
        "alerts": "https://services.swpc.noaa.gov/products/alerts.json",
    }
    interval = 30 * 60
    keep_days = 60

    def parse(self, bodies):
        out = []
        if "alerts" in bodies:
            for a in json.loads(bodies["alerts"]):
                text = a["message"].replace("\r\n", "\n").strip()
                # The line that says what it is starts with one of these words.
                head = re.search(r"^(?:EXTENDED |CONTINUED |CANCEL )?(?:ALERT|WARNING|WATCH|SUMMARY)\s*:.*$", text, re.M)
                when = parse_time(a["issue_datetime"])
                out.append(Record(
                    id=f"swpc:{a['product_id']}:{when}", kind="spaceweather", title=(head.group(0) if head else text.split("\n")[0]).strip().capitalize(),
                    summary=text[:2000], url="https://www.swpc.noaa.gov/products/alerts-watches-and-warnings",
                    event_time=when, published=when, status="reported", confidence="official", data={"product": a["product_id"]},
                ))
        if "kp" in bodies:
            rows = [r for r in json.loads(bodies["kp"]) if isinstance(r, dict) and r.get("Kp") is not None]
            if rows:
                last = rows[-1]
                kp = float(last["Kp"])
                level = "quiet" if kp < 4 else "active" if kp < 5 else f"storm level G{min(5, int(kp) - 4)}"
                out.append(Record(
                    id="swpc:kp", kind="spaceweather", title=f"Planetary K index {kp:g}: {level}",
                    summary="How disturbed Earth's magnetic field is, from 0 to 9. High values can bring aurora further south and disturb shortwave radio.",
                    url="https://www.swpc.noaa.gov/products/planetary-k-index", event_time=parse_time(last["time_tag"]),
                    published=parse_time(last["time_tag"]), status="observed", confidence="official",
                    data={"kp": kp, "series": [[parse_time(r["time_tag"]), float(r["Kp"])] for r in rows]},
                ))
        return out
