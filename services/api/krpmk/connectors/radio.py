"""Broadcast stations that stream openly, from the Radio Browser directory."""

import json
import re
from datetime import UTC, datetime, timedelta
from functools import cache

from ..config import BUNDLED
from ..feeds import web_link
from ..geo import valid_point
from ..models import Record, parse_time
from .base import DAY, Connector


class RadioBrowser(Connector):
    id = "radio-browser"
    name = "Radio Browser"
    area = "Radio"
    description = "Broadcast stations around the world with open streams. Playing one connects you straight to the broadcaster."
    coverage = "Kept by volunteers. Only stations with a place on the map and a stream that worked at the last check."
    homepage = "https://www.radio-browser.info/"
    terms_url = "https://www.radio-browser.info/faq"
    license = "Public domain directory; each stream belongs to its broadcaster"
    attribution = "Radio Browser community"
    urls = {
        "stations": "https://de1.api.radio-browser.info/json/stations/search?has_geo_info=true&hidebroken=true&order=votes&reverse=true&limit=5000"
    }
    interval = 2 * DAY
    replace = True

    def parse(self, bodies):
        out = []
        for s in json.loads(bodies["stations"]):
            stream = web_link(s.get("url_resolved") or s.get("url"))
            point = valid_point(s.get("geo_lat"), s.get("geo_long"))
            name = " ".join((s.get("name") or "").split())
            if not stream or not point or not name:
                continue
            tags = [t.strip() for t in (s.get("tags") or "").split(",") if t.strip()][:8]
            place = ", ".join(x for x in (s.get("state"), s.get("country")) if x)
            out.append(Record(
                id=f"station:{s['stationuuid']}", kind="station", title=name[:160],
                summary=" · ".join(x for x in (place, (s.get("language") or "").title().replace(",", ", "), ", ".join(tags[:4])) if x),
                url=web_link(s.get("homepage")), lat=point[0], lon=point[1], precision="approximate",
                country=s.get("countrycode") or None, status="documented", confidence="community",
                data={"stream": stream, "codec": s.get("codec"), "bitrate": s.get("bitrate") or None, "hls": bool(s.get("hls")),
                      "tags": tags, "language": s.get("language") or None, "votes": s.get("votes"), "place": place,
                      "last_check": parse_time(s.get("lastcheckoktime_iso8601"))},
            ))
        return out


class Eibi(Connector):
    """Who is meant to be on which shortwave frequency, and when. Looked things up in, not shown one by one."""

    id = "eibi"
    name = "EiBi shortwave schedule"
    area = "Radio"
    type = "csv"
    description = "Which station is planned on which shortwave frequency at what time. The scanner uses it to say what you may be hearing."
    coverage = "A volunteer's list, changed twice a year. A station on the list isn't always on the air, and some on the air aren't on the list."
    homepage = "http://www.eibispace.de/"
    terms_url = "http://www.eibispace.de/dx/README.TXT"
    license = "Free to download, use, copy and distribute"
    attribution = "Shortwave schedule: EiBi, Eike Bierwirth"
    interval = 7 * DAY
    raw = True

    @property
    def urls(self):
        return {"schedule": f"http://www.eibispace.de/dx/sked-{season(datetime.now(UTC))}.csv"}

    def parse(self, bodies):
        for body in bodies.values():
            if len(rows(body)) < 3:
                raise ValueError("This is not a schedule in EiBi's format")
        return []

    def tally(self, bodies):
        return sum(len(rows(b)) for b in bodies.values())


def season(day: datetime) -> str:
    """Broadcasters change frequencies with the clocks: a26 is the summer of 2026, b26 the winter that begins that year."""
    def last_sunday(year, month):
        end = datetime(year, month, 31, 1, tzinfo=UTC)
        return end - timedelta(days=(end.weekday() + 1) % 7)
    if day < last_sunday(day.year, 3):
        return f"b{(day.year - 1) % 100:02}"
    return f"{'a' if day < last_sunday(day.year, 10) else 'b'}{day.year % 100:02}"


def rows(body: bytes) -> list[list[str]]:
    out = []
    for line in body.decode("latin-1").splitlines():
        cells = line.split(";")
        if len(cells) >= 11 and re.fullmatch(r"[\d.]+", cells[0]) and re.fullmatch(r"\d{4}-\d{4}", cells[1]) and cells[8] != "8":
            out.append(cells)
    return out


_DAYS = ("Mo", "Tu", "We", "Th", "Fr", "Sa", "Su")


def on_day(rule: str, day: datetime) -> bool | None:
    """Whether a rule covers the day; None when it can't be told, as for "irregular"."""
    if not rule:
        return True
    if rule.isdigit():
        return str(day.isoweekday()) in rule
    if m := re.fullmatch(r"(\w\w)-(\w\w)", rule):
        if m[1] in _DAYS and m[2] in _DAYS:
            a, b, d = _DAYS.index(m[1]), _DAYS.index(m[2]), day.weekday()
            return a <= d <= b if a <= b else d >= a or d <= b
    if re.fullmatch(r"(Mo|Tu|We|Th|Fr|Sa|Su)+", rule):
        return _DAYS[day.weekday()] in re.findall("..", rule)
    if m := re.fullmatch(r"(\d{1,2})([A-Z][a-z]{2})", rule):
        return day.strftime("%b") == m[2] and day.day == int(m[1])
    return None


def on_air(all_rows: list[list[str]], low: float, high: float, at: datetime) -> list[dict]:
    """What the schedule has between two frequencies in kHz at a moment."""
    minute = at.hour * 60 + at.minute
    out = []
    for r in all_rows:
        khz = float(r[0])
        if not low <= khz <= high:
            continue
        start, end = (int(t[:2]) * 60 + int(t[2:]) for t in r[1].split("-"))
        # After midnight, a broadcast belongs to the day it began.
        late = end <= start and minute < end
        if not (start <= minute < end or (end <= start and (minute >= start or late))):
            continue
        day = on_day(r[2], at - timedelta(days=1) if late else at)
        if day is False:
            continue
        out.append({"khz": khz, "station": r[4], "language": _codes()["languages"].get(r[5].split(",")[0], r[5]) if r[5] else None, "country": _codes()["countries"].get(r[3], r[3]),
                    "target": r[6], "until": f"{r[1][5:7]}:{r[1][7:9]}" if r[1] != "0000-2400" else None, "sure": day is True})
    return sorted(out, key=lambda x: (x["khz"], not x["sure"]))


@cache
def _codes() -> dict:
    return json.loads((BUNDLED / "eibi-codes.json").read_text())
