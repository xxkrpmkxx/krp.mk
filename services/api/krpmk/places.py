"""Places somebody keeps an eye on: what open sources say about a town, gathered in one feed.

A place is a town or a city, found by name on the map. It can't be an address or a person.
Every source here is read the way its owner allows: official interfaces, open feeds, and one
forum whose rules let programs read it slowly. Those that ask for a key get the person's own.
"""

import asyncio
import base64
import contextlib
import html
import json
import logging
import math
import re
import time
import unicodedata
from collections import Counter
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import parse_qs, quote, quote_plus, urlsplit
from xml.sax.saxutils import quoteattr
from zoneinfo import ZoneInfo

import httpx

from . import net, watch
from .db import Database
from .feeds import parse_feed, plain, web_link
from .models import now
from .secrets import Secrets

log = logging.getLogger("krpmk.places")
MINUTE, HOUR, DAY = 60, 3600, 86_400
LANGUAGE = {"SE": "sv", "NO": "nb", "DK": "da", "FI": "fi", "IS": "is", "DE": "de", "AT": "de", "CH": "de", "FR": "fr", "ES": "es", "IT": "it", "PT": "pt", "BR": "pt", "NL": "nl", "BE": "nl", "PL": "pl", "CZ": "cs", "RO": "ro", "HU": "hu", "HR": "hr", "TR": "tr", "MX": "es", "AR": "es", "CO": "es", "CL": "es", "PE": "es"}
SWEDEN = ZoneInfo("Europe/Stockholm")


def distance(a_lat, a_lon, b_lat, b_lon) -> float:
    """Kilometres over the ground."""
    p, q = math.radians(a_lat), math.radians(b_lat)
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b_lon - a_lon) / 2) ** 2
    return 12_742 * math.asin(min(1, math.sqrt(h)))


def fold(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(c))


def mentions(text: str, name: str) -> bool:
    """The name as a word of its own, also in the possessive: "Malmös"."""
    return re.search(rf"(?<!\w){re.escape(name.casefold())}(?:'?s)?(?!\w)", text.casefold()) is not None


def mentioned(text: str, place: dict) -> bool:
    return any(mentions(text, n) for n in (place["name"], place["also"]) if n)


def said(text: str) -> str | None:
    """What a post says, without addresses. None when it is mostly tags, or nothing."""
    if text.count("#") > 7:
        return None
    text = re.sub(r"\s*(?:RE: )?https?://\S+", "", plain(text, 420))
    text = re.sub(r"\n{2,}", "\n", text).strip()
    return text if len(re.sub(r"[#@]\S+", "", text).strip()) >= 15 else None


def iso(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def loads(body: bytes):
    try:
        return json.loads(body)
    except ValueError as error:
        raise net.FetchError("The answer isn't what was expected") from error


async def _get(http, url: str, *, headers=None, most=8_000_000) -> bytes:
    return (await net.fetch(http, url, max_bytes=most, headers=headers)).body


async def _post(http, url: str, *, content, headers) -> bytes:
    try:
        r = await http.post(url, content=content, headers=headers, follow_redirects=False, timeout=30)
    except httpx.HTTPError as error:
        raise net.FetchError(f"Could not reach the source: {type(error).__name__}") from error
    if r.status_code in (401, 403):
        raise net.FetchError("The key was not accepted")
    if r.status_code >= 300 or len(r.content) > 8_000_000:
        raise net.FetchError(f"The source answered {r.status_code}")
    return r.content


# What can be asked. Each gives items: id, kind, title, and what else is known.

class Source:
    id = name = kind = homepage = terms = ""
    # How much weight it bears: official, media, or talk that nobody has checked.
    trust = "media"
    every = 15 * MINUTE
    key: str | None = None        # what the key is called, if one is needed
    key_help = ""
    replace = False               # the answer is the whole truth of the moment
    countries: tuple[str, ...] = ()

    def fits(self, place) -> bool:
        return not self.countries or place["country"] in self.countries

    async def read(self, http, place, key) -> list[dict]:
        raise NotImplementedError


class PoliceSe(Source):
    id, name, kind, trust = "police-se", "Swedish Police", "police", "official"
    homepage, terms = "https://polisen.se/aktuellt/polisens-nyheter/", "https://polisen.se/om-polisen/om-webbplatsen/oppna-data/api-over-polisens-handelser/"
    every, countries = 5 * MINUTE, ("SE",)

    async def read(self, http, place, key):
        names = [n for n in (place["name"], place["region"]) if n]
        body = await _get(http, "https://polisen.se/api/events?locationname=" + quote(";".join(names)))
        out = []
        for e in loads(body):
            at = e.get("location", {}).get("name", "")
            text = f"{e.get('name', '')} {e.get('summary', '')}"
            if at != place["name"] and not mentioned(text, place):
                continue
            when = re.sub(r"^(\S+ )(\d):", r"\g<1>0\2:", e["datetime"])
            out.append({"id": str(e["id"]), "title": f"{e['type']}, {at}", "text": plain(e.get("summary", "")), "url": "https://polisen.se" + e["url"], "at": iso(datetime.strptime(when, "%Y-%m-%d %H:%M:%S %z"))})
        return out


class PoliceUk(Source):
    id, name, kind, trust = "police-uk", "UK Police", "police", "official"
    homepage, terms = "https://data.police.uk/", "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
    every, countries, replace = DAY, ("GB",), True

    async def read(self, http, place, key):
        crimes = loads(await _get(http, f"https://data.police.uk/api/crimes-street/all-crime?lat={place['lat']}&lng={place['lon']}", most=20_000_000))
        if not crimes:
            return []
        month = crimes[0]["month"]
        kinds = Counter(c["category"].replace("-", " ") for c in crimes)
        most = ", ".join(f"{n} {k}" for k, n in kinds.most_common(5))
        return [{"id": month, "title": f"{len(crimes)} crimes recorded within a mile of the centre in {month}", "text": f"Most of them: {most}. The police publish these with a month or two of delay.", "url": "https://www.police.uk/", "at": month + "-28T00:00:00Z"}]


class News(Source):
    id, name, kind = "news", "News search", "news"
    homepage, terms = "https://www.bing.com/news", "https://www.microsoft.com/servicesagreement/"
    every = 15 * MINUTE

    async def read(self, http, place, key):
        body = await _get(http, f"https://www.bing.com/news/search?q={quote_plus(chr(34) + place['name'] + chr(34))}&format=rss&cc={place['country']}&qft=sortbydate%3d%221%22")
        out = []
        for e in parse_feed(body)[1]:
            # The link goes by way of the search engine; the article's own address is inside it.
            url = parse_qs(urlsplit(e.get("url") or "").query).get("url", [e.get("url")])[0]
            text = plain(e.get("summary", ""), 300)
            if not web_link(url) or not mentioned(f"{e.get('title', '')} {text}", place):
                continue
            out.append({"id": url, "title": e["title"], "text": text, "url": url, "by": urlsplit(url).hostname.removeprefix("www."), "at": e.get("published")})
        return out


class SvtLocal(Source):
    id, name, kind = "svt", "SVT local news", "news"
    homepage, terms = "https://www.svt.se/nyheter/lokalt/", "https://www.svt.se/robots.txt"
    every, countries = 15 * MINUTE, ("SE",)
    AREAS = {"stockholm": "stockholm", "skane": "skane", "vastra gotaland": "vast", "ostergotland": "ost", "uppsala": "uppsala", "sodermanland": "sormland", "vastmanland": "vastmanland", "orebro": "orebro", "dalarna": "dalarna",
             "gavleborg": "gavleborg", "vasternorrland": "vasternorrland", "jamtland": "jamtland", "vasterbotten": "vasterbotten", "norrbotten": "norrbotten", "varmland": "varmland", "halland": "halland", "kronoberg": "smaland",
             "jonkoping": "jonkoping", "blekinge": "blekinge"}

    def area(self, place):
        region = fold(place["region"] or "")
        return next((slug for name, slug in self.AREAS.items() if region.startswith(name)), None)

    def fits(self, place):
        return super().fits(place) and self.area(place) is not None

    async def read(self, http, place, key):
        area = self.area(place)
        # An area is a whole county, except where it carries the town's own name.
        whole = fold(place["name"]) == area
        entries = parse_feed(await _get(http, f"https://www.svt.se/nyheter/lokalt/{area}/rss.xml"))[1]
        return [{"id": e["url"], "title": e["title"], "text": plain(e.get("summary", ""), 300), "url": e["url"], "by": "svt.se", "at": e.get("published")}
                for e in entries if e.get("url") and (whole or mentioned(f"{e['title']} {e.get('summary', '')}", place))]


class Bluesky(Source):
    id, name, kind, trust = "bluesky", "Bluesky", "post", "talk"
    homepage, terms = "https://bsky.app/", "https://bsky.social/about/support/tos"
    every = 5 * MINUTE

    async def read(self, http, place, key):
        out = []
        for p in loads(await _get(http, f"https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q={quote(chr(34) + place['name'] + chr(34))}&limit=50&sort=latest"))["posts"]:
            who, text = p["author"], p["record"].get("text", "")
            # Labels say what is adult, spam, or not for people who aren't signed in.
            labels = {x.get("val") for x in (p.get("labels") or []) + (who.get("labels") or [])} - {"bot"}
            says = said(text)
            if labels or p["record"].get("reply") or not says or not mentioned(text.replace("#", " "), place):
                continue
            out.append({"id": p["uri"], "title": says, "url": f"https://bsky.app/profile/{who['handle']}/post/{p['uri'].rsplit('/', 1)[-1]}", "by": "@" + who["handle"], "at": p["indexedAt"]})
        return out


class Mastodon(Source):
    id, name, kind, trust = "mastodon", "Mastodon", "post", "talk"
    homepage, terms = "https://mastodon.social/", "https://mastodon.social/about"
    every = 10 * MINUTE

    async def read(self, http, place, key):
        tag = re.sub(r"\W", "", place["name"].casefold())
        posts = loads(await _get(http, f"https://mastodon.social/api/v1/timelines/tag/{quote(tag)}?limit=30"))
        return [{"id": p["uri"], "title": said(plain(p["content"], 420)), "url": web_link(p["url"]) or web_link(p["uri"]), "by": "@" + p["account"]["acct"], "at": p["created_at"]}
                for p in posts if not p.get("sensitive") and p.get("visibility") == "public" and said(plain(p["content"], 420))]


class Flashback(Source):
    """Titles and links only: neither what is written there nor who wrote it is kept."""

    id, name, kind, trust = "flashback", "Flashback", "forum", "talk"
    homepage, terms = "https://www.flashback.org/", "https://www.flashback.org/robots.txt"
    every, countries = 15 * MINUTE, ("SE",)
    BOARDS = {"f249": "Current crimes", "f248": "Organised crime"}

    def __init__(self):
        self._pages: dict[str, tuple[float, list[dict]]] = {}

    async def read(self, http, place, key):
        out = []
        for board, title in self.BOARDS.items():
            kept = self._pages.get(board)
            # One visit to each list serves every town, and the forum asks for five seconds between visits.
            if not kept or time.monotonic() - kept[0] > 10 * MINUTE:
                body = await _get(http, f"https://www.flashback.org/{board}")
                kept = self._pages[board] = (time.monotonic(), threads(body.decode("latin-1"), datetime.now(SWEDEN)))
                await asyncio.sleep(6)
            out += [{**t, "by": title} for t in kept[1] if mentioned(t["title"], place)]
        return out


def threads(page: str, today: datetime) -> list[dict]:
    out = []
    for part in page.split('id="td_title_')[1:]:
        m = re.search(r'<a href="/(t\d+)" id="thread_title_\d+">(.*?)</a>', part, re.S)
        when = re.search(r'td_last_post.*?<div>\s*(Idag|Ig[^<\s]*|\d{4}-\d\d-\d\d)\s*<span class="time">(\d\d):(\d\d)', part, re.S)
        if not m or not when:
            continue
        replies = re.search(r"([\d\s]+) svar", html.unescape(part).replace("\xa0", ""))
        day = today.date() if when[1] == "Idag" else today.date() - timedelta(days=1) if when[1].startswith("Ig") else datetime.fromisoformat(when[1]).date()
        out.append({"id": m[1], "title": plain(m[2], 300), "url": f"https://www.flashback.org/{m[1]}", "at": iso(datetime(day.year, day.month, day.day, int(when[2]), int(when[3]), tzinfo=SWEDEN)),
                    "text": f"Latest of {int(replies[1])} replies" if replies and replies[1].strip() else ""})
    return out


class Reddit(Source):
    id, name, kind, trust = "reddit", "Reddit", "forum", "talk"
    homepage, terms = "https://www.reddit.com/", "https://www.redditinc.com/policies/data-api-terms"
    key, key_help = "Client ID and secret, with a colon between", "Free for personal use. Create an app of the type “script” at reddit.com/prefs/apps. Reddit now has to approve new ones, and may say no."

    async def read(self, http, place, key):
        token = loads(await _post(http, "https://www.reddit.com/api/v1/access_token", content="grant_type=client_credentials",
                                  headers={"Authorization": "Basic " + base64.b64encode(key.encode()).decode(), "Content-Type": "application/x-www-form-urlencoded"})).get("access_token")
        if not token:
            raise net.FetchError("The key was not accepted")
        found = loads(await _get(http, f"https://oauth.reddit.com/search?q={quote(chr(34) + place['name'] + chr(34))}&sort=new&limit=50&raw_json=1", headers={"Authorization": f"Bearer {token}"}))
        return [{"id": d["name"], "title": plain(d["title"], 300), "text": plain(d.get("selftext", ""), 240), "url": "https://www.reddit.com" + d["permalink"], "by": f"r/{d['subreddit']}", "at": iso(datetime.fromtimestamp(d["created_utc"], UTC))}
                for d in (c["data"] for c in found["data"]["children"]) if not d.get("over_18") and mentioned(f"{d['title']} {d['subreddit']} {d.get('selftext', '')}", place)]


class X(Source):
    id, name, kind, trust = "x", "X", "post", "talk"
    homepage, terms = "https://x.com/", "https://developer.x.com/en/developer-terms/policy"
    key, key_help = "Bearer token", "X charges for every post read, and this reads up to 25 every half hour for each town. That can pass 150 dollars a month. Get a token at console.x.com."
    every = 30 * MINUTE

    async def read(self, http, place, key):
        ask = quote(f'"{place["name"]}" -is:retweet -is:reply')
        found = loads(await _get(http, f"https://api.x.com/2/tweets/search/recent?query={ask}&max_results=25&tweet.fields=created_at,possibly_sensitive&expansions=author_id&user.fields=username", headers={"Authorization": f"Bearer {key}"}))
        names = {u["id"]: u["username"] for u in found.get("includes", {}).get("users", [])}
        return [{"id": t["id"], "title": plain(t["text"], 400), "url": f"https://x.com/i/status/{t['id']}", "by": "@" + names.get(t["author_id"], "unknown"), "at": t["created_at"]} for t in found.get("data", []) if not t.get("possibly_sensitive")]


class Traffic(Source):
    id, name, kind, trust = "sr-traffic", "Swedish Radio traffic", "traffic", "media"
    homepage, terms = "https://sverigesradio.se/trafik", "https://api.sr.se/api/documentation/v2/index.html"
    every, countries, replace = 5 * MINUTE, ("SE",), True

    async def read(self, http, place, key):
        body = loads(await _get(http, f"https://api.sr.se/api/v2/traffic/messages?format=json&size=100&latitude={place['lat']}&longitude={place['lon']}"))
        out = []
        for m in body["messages"]:
            if distance(place["lat"], place["lon"], m["latitude"], m["longitude"]) > 35:
                continue
            at = int(re.search(r"\d+", m["createddate"])[0]) / 1000
            out.append({"id": str(m["id"]), "title": f"{m['title'].strip()}: {m['subcategory']}", "text": plain(f"{m.get('exactlocation', '')}. {m.get('description', '')}", 400), "url": "https://sverigesradio.se/trafik", "at": iso(datetime.fromtimestamp(at, UTC))})
        return out


class Warnings(Source):
    id, name, kind, trust = "smhi", "SMHI warnings", "alert", "official"
    homepage, terms = "https://www.smhi.se/vader/varningar-och-brandrisk/", "https://www.smhi.se/data/om-smhis-data/villkor-for-anvandning"
    every, countries, replace = 15 * MINUTE, ("SE",), True

    async def read(self, http, place, key):
        out = []
        for w in loads(await _get(http, "https://opendata-download-warnings.smhi.se/ibww/api/version/1/warning.json")):
            for a in w["warningAreas"]:
                if place["region"] not in {x["sv"] for x in a.get("affectedAreas", [])}:
                    continue
                text = next((d["text"]["en"] for d in a.get("descriptions", []) if d["title"]["code"] == "INCIDENT"), "")
                out.append({"id": f"{w['id']}-{a['id']}", "title": f"{a['warningLevel']['en']}: {w['event']['en'].lower()}", "text": plain(text, 500), "url": self.homepage, "at": iso(datetime.fromisoformat(a["published"].replace("Z", "+00:00")))})
        return out


async def trafikverket(http, key: str, what: str, body: str, limit: int = 500) -> list[dict]:
    """One question to the Swedish Transport Administration. `body` is ours alone; nothing from outside goes in unescaped."""
    ask = f'<REQUEST><LOGIN authenticationkey={quoteattr(key)}/><QUERY {what} limit="{limit}">{body}</QUERY></REQUEST>'
    answer = loads(await _post(http, "https://api.trafikinfo.trafikverket.se/v2/data.json", content=ask.encode(), headers={"Content-Type": "text/xml"}))["RESPONSE"]["RESULT"][0]
    return next((v for v in answer.values() if isinstance(v, list)), [])


class Roads(Source):
    id, name, kind, trust = "trafikverket-roads", "Accidents on the road", "traffic", "official"
    homepage, terms = "https://data.trafikverket.se/", "https://data.trafikverket.se/"
    key, key_help = "API key", "Free, and the same key as for the road cameras. Sign up at data.trafikverket.se."
    every, countries = 4 * MINUTE, ("SE",)
    planned = {"MaintenanceWorks", "ConstructionWorks", "TransitInformation", "SpeedManagement"}

    async def read(self, http, place, key):
        found = await trafikverket(http, key, 'objecttype="Situation" namespace="road.trafficinfo" schemaversion="1.6"',
            f'<FILTER><NOTIN name="Deviation.MessageTypeValue" value="MaintenanceWorks,ConstructionWorks"/><WITHIN name="Deviation.Geometry.Point.WGS84" shape="center" value="{place["lon"]} {place["lat"]}" radius="35000m"/></FILTER><EXCLUDE>Deviation.Geometry</EXCLUDE>')
        out = []
        for d in (d for s in found if not s.get("Deleted") for d in s.get("Deviation", [])):
            began = datetime.fromisoformat(d["StartTime"])
            # A planned closure only counts when it is a big one, and nothing does before it has begun.
            if d["MessageTypeValue"] in self.planned or began > datetime.now(UTC) or d["MessageTypeValue"] in ("RoadOrCarriagewayOrLaneManagement", "ReroutingManagement") and (d.get("SeverityCode") or 0) < 4:
                continue
            until = datetime.fromisoformat(d["EndTime"]).astimezone(SWEDEN) if d.get("EndTime") else None
            road = " ".join(x for x in (d.get("RoadNumber"), d.get("RoadName")) if x)
            text = " ".join(x.strip().rstrip(".") + "." for x in (d.get("Message"), d.get("LocationDescriptor"), d.get("SeverityText"), f"Expected to last until {until:%-d %b %H:%M}" if until else None) if x and x.strip())
            out.append({"id": d["Id"], "title": ": ".join(x for x in (d.get("MessageCode") or d["MessageType"], road) if x), "text": plain(text, 500), "url": "https://www.trafikverket.se/trafikinformation/vag/", "at": iso(began)})
        return out


STATIONS: dict[str, str] = {}


async def trains(http, key: str, place) -> list[dict]:
    """Trains that have told where they are in the last ten minutes, and where the timetable says they're going."""
    found = await trafikverket(http, key, 'objecttype="TrainPosition" namespace="järnväg.trafikinfo" schemaversion="1.1"',
        f'<FILTER><NEAR name="Position.WGS84" value="{place["lon"]} {place["lat"]}" maxdistance="{RAIL * 1000}"/><GT name="TimeStamp" value="$dateadd(-0.00:10:00)"/><EQ name="Status.Active" value="true"/></FILTER>')
    numbers = {t["Train"]["AdvertisedTrainNumber"] for t in found if str(t["Train"].get("AdvertisedTrainNumber", "")).isdigit()}
    plan = {}
    if numbers:
        if not STATIONS:
            STATIONS.update({s["LocationSignature"]: s["AdvertisedLocationName"] for s in await trafikverket(http, key, 'objecttype="TrainStation" namespace="rail.infrastructure" schemaversion="1.5"', "<INCLUDE>LocationSignature</INCLUDE><INCLUDE>AdvertisedLocationName</INCLUDE>", 5000)})
        for a in await trafikverket(http, key, 'objecttype="TrainAnnouncement" schemaversion="1.9"',
                f'<FILTER><IN name="AdvertisedTrainIdent" value="{",".join(sorted(numbers))}"/><EQ name="Advertised" value="true"/><GT name="AdvertisedTimeAtLocation" value="$dateadd(-0.06:00:00)"/><LT name="AdvertisedTimeAtLocation" value="$dateadd(0.06:00:00)"/></FILTER>'
                "<INCLUDE>AdvertisedTrainIdent</INCLUDE><INCLUDE>ToLocation</INCLUDE><INCLUDE>ProductInformation</INCLUDE>", 5000):
            if a.get("ToLocation"):
                plan[a["AdvertisedTrainIdent"]] = a
    out = {}
    for t in found:
        m, number = re.search(r"\(([\d.]+) ([\d.]+)", t["Position"]["WGS84"]), str(t["Train"].get("AdvertisedTrainNumber") or t["Train"]["OperationalTrainNumber"])
        a = plan.get(number, {})
        lat, lon = float(m[2]), float(m[1])
        out[number] = {"number": number, "kind": ", ".join(p["Description"] for p in a.get("ProductInformation", []) if p.get("Description")) or None, "to": ", ".join(STATIONS.get(x["LocationName"], x["LocationName"]) for x in a.get("ToLocation", [])) or None,
                       "lat": lat, "lon": lon, "course": t.get("Bearing"), "speed": t["Speed"] if t.get("Speed", -1) >= 0 else None, "at": iso(datetime.fromisoformat(t["TimeStamp"])), "km": round(distance(place["lat"], place["lon"], lat, lon), 1)}
    return sorted(out.values(), key=lambda t: t["km"])


class Vma(Source):
    id, name, kind, trust = "vma", "VMA, important public warnings", "alert", "official"
    homepage, terms = "https://www.sverigesradio.se/vma", "https://vmaapi.sr.se/index.html"
    every, countries = 2 * MINUTE, ("SE",)

    async def read(self, http, place, key):
        out = []
        for a in loads(await _get(http, "https://vmaapi.sr.se/api/v3/alerts"))["alerts"]:
            info = a.get("info") or []
            info = [info] if isinstance(info, dict) else info
            if a.get("msgType") == "Cancel" or a.get("status") != "Actual" or not info:
                continue
            i = next((x for x in info if str(x.get("language", "")).startswith("sv")), info[0])
            text = i.get("description") or i.get("headline") or i.get("event") or ""
            areas = " ".join(x.get("areaDesc") or "" for x in i.get("area") or [])
            # Sent to a county, a town, or everybody.
            county = (place["region"] or "").removesuffix(" län").removesuffix("s")
            if areas and not (mentioned(f"{areas} {text}", place) or county and county.lower() in areas.lower() or re.search(r"\b(hela landet|sverige)\b", areas, re.I)):
                continue
            out.append({"id": a.get("incidents") or a["identifier"], "title": plain(i.get("headline") or f"Viktigt meddelande till allmänheten{f': {areas}' if areas else ''}", 200), "text": plain(text, 900), "url": web_link(i.get("web")) or self.homepage, "at": iso(datetime.fromisoformat(a["sent"])), "urgent": True})
        return out


class Heat(Source):
    id, name, kind, trust = "firms", "Fires seen from space", "fire", "official"
    homepage, terms = "https://firms.modaps.eosdis.nasa.gov/", "https://www.earthdata.nasa.gov/engage/open-data-services-software-policies/data-use-guidance"
    key, key_help = "Map key", "Free, by e-mail. Ask for one at firms.modaps.eosdis.nasa.gov/api/map_key. It also puts fires on the globe."
    every = 60 * MINUTE

    async def read(self, http, place, key):
        from .live import fires, gather_fires
        up, side = 0.3, 0.3 / max(0.05, math.cos(math.radians(place["lat"])))
        area = f"{max(-180, place['lon'] - side):.2f},{max(-90, place['lat'] - up):.2f},{min(180, place['lon'] + side):.2f},{min(90, place['lat'] + up):.2f}"
        out = []
        for f in gather_fires(await fires(http, key, area), 0.03)[:10]:
            km = distance(place["lat"], place["lon"], f["lat"], f["lon"])
            # A place that is always hot is a chimney: one line for each day is enough.
            out.append({"id": f"{f['at'][:10]}:{f['lat']:.2f}:{f['lon']:.2f}", "title": f"Heat seen from space, {km:.0f} km away", "text": f"{f['total']:.0f} MW at {f['lat']:.3f}, {f['lon']:.3f}. It may be a fire, a burning field, a gas flare or a factory.",
                        "url": f"https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@{f['lon']},{f['lat']},12.0z", "at": f["at"]})
        return out


RAIL = 50
SOURCES: dict[str, Source] = {s.id: s for s in (PoliceSe(), PoliceUk(), News(), SvtLocal(), Flashback(), Bluesky(), Mastodon(), Reddit(), X(), Warnings(), Traffic(), Roads(), Vma(), Heat())}
# Sources that are asked with the same key.
SAME_KEY = {"trafikverket-roads": "trafikverket"}


# Cameras. Lists are read once a day; a picture only when somebody is looking.

class Cameras:
    id = name = credit = homepage = ""
    key: str | None = None
    key_help = ""
    reach = 25

    def fits(self, place) -> bool:
        return True

    async def read(self, http, place, key) -> list[dict]:
        raise NotImplementedError


class London(Cameras):
    id, name, credit, homepage = "tfl", "London traffic cameras", "Powered by TfL Open Data", "https://tfl.gov.uk/info-for/open-data-users/"

    def fits(self, place):
        return distance(place["lat"], place["lon"], 51.507, -0.128) < 45

    async def read(self, http, place, key):
        out = []
        for c in loads(await _get(http, "https://api.tfl.gov.uk/Place/Type/JamCam")):
            p = {x["key"]: x["value"] for x in c["additionalProperties"]}
            if p.get("available") == "true":
                out.append({"name": c["commonName"], "lat": c["lat"], "lon": c["lon"], "image": p.get("imageUrl"), "video": p.get("videoUrl")})
        return out


class Finland(Cameras):
    id, name, credit, homepage = "digitraffic", "Finnish road cameras", "Fintraffic / digitraffic.fi, CC BY 4.0", "https://www.digitraffic.fi/en/"
    reach = 40

    def fits(self, place):
        return place["country"] == "FI"

    async def read(self, http, place, key):
        out = []
        for f in loads(await _get(http, "https://tie.digitraffic.fi/api/weathercam/v1/stations"))["features"]:
            lon, lat = f["geometry"]["coordinates"][:2]
            for p in f["properties"]["presets"][:2]:
                if p["inCollection"]:
                    out.append({"name": f["properties"]["name"].replace("_", " "), "lat": lat, "lon": lon, "image": f"https://weathercam.digitraffic.fi/{p['id']}.jpg"})
        return out


class Singapore(Cameras):
    id, name, credit, homepage = "singapore", "Singapore traffic cameras", "Land Transport Authority, data.gov.sg", "https://data.gov.sg/"

    def fits(self, place):
        return place["country"] == "SG"

    async def read(self, http, place, key):
        return [{"name": f"Camera {c['camera_id']}", "lat": c["location"]["latitude"], "lon": c["location"]["longitude"], "image": c["image"]}
                for c in loads(await _get(http, "https://api.data.gov.sg/v1/transport/traffic-images"))["items"][0]["cameras"]]


class HongKong(Cameras):
    id, name, credit, homepage = "hongkong", "Hong Kong traffic cameras", "Transport Department, data.gov.hk", "https://data.gov.hk/"

    def fits(self, place):
        return distance(place["lat"], place["lon"], 22.35, 114.13) < 40

    async def read(self, http, place, key):
        page = (await _get(http, "https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_En.xml")).decode(errors="replace")
        out = []
        for part in page.split("<image>")[1:]:
            v = {k: html.unescape(x) for k, x in re.findall(r"<(description|latitude|longitude|url)>([^<]*)<", part)}
            if len(v) == 4:
                out.append({"name": re.sub(r"\s*\[\w+\]$", "", v["description"]), "lat": float(v["latitude"]), "lon": float(v["longitude"]), "image": v["url"]})
        return out


class California(Cameras):
    id, name, credit, homepage = "caltrans", "California road cameras", "Caltrans", "https://cwwp2.dot.ca.gov/"
    AREAS = {3: (38.6, -121.5), 4: (37.75, -122.3), 5: (35.6, -120.9), 6: (36.3, -119.4), 7: (34.05, -118.25), 8: (34.0, -117.2), 10: (37.8, -121.1), 11: (32.8, -117.1), 12: (33.7, -117.8)}

    def area(self, place):
        n, d = min(((n, distance(place["lat"], place["lon"], *at)) for n, at in self.AREAS.items()), key=lambda x: x[1])
        return n if d < 110 else None

    def fits(self, place):
        return place["country"] == "US" and self.area(place) is not None

    async def read(self, http, place, key):
        n = self.area(place)
        out = []
        for c in loads(await _get(http, f"https://cwwp2.dot.ca.gov/data/d{n}/cctv/cctvStatusD{n:02}.json"))["data"]:
            c = c["cctv"]
            if c["inService"] == "true":
                out.append({"name": c["location"]["locationName"], "lat": float(c["location"]["latitude"]), "lon": float(c["location"]["longitude"]), "image": c["imageData"]["static"]["currentImageURL"]})
        return out


class MapLinks(Cameras):
    id, name, credit, homepage = "osm", "Webcams on the map", "© OpenStreetMap contributors, ODbL", "https://www.openstreetmap.org/copyright"

    async def read(self, http, place, key):
        near = f"(around:25000,{place['lat']},{place['lon']})"
        ask = f'[out:json][timeout:25];(nwr{near}["contact:webcam"];nwr{near}["webcam"~"^http"];);out center 40;'
        out = []
        for e in loads(await _get(http, "https://overpass-api.de/api/interpreter?data=" + quote(ask)))["elements"]:
            t, at = e["tags"], e.get("center", e)
            page = web_link(t.get("contact:webcam") or t.get("webcam"))
            if page:
                out.append({"name": t.get("name") or urlsplit(page).hostname, "lat": at["lat"], "lon": at["lon"], "page": page})
        return out


class Sweden(Cameras):
    id, name, credit, homepage = "trafikverket", "Swedish road cameras", "Trafikverket", "https://data.trafikverket.se/"
    key, key_help = "API key", "Free. Sign up at data.trafikverket.se and create a key."
    reach = 40

    def fits(self, place):
        return place["country"] == "SE"

    async def read(self, http, place, key):
        found = await trafikverket(http, key, 'objecttype="Camera" schemaversion="1"', f'<FILTER><EQ name="Active" value="true"/><NEAR name="Geometry.WGS84" value="{place["lon"]} {place["lat"]}" maxdistance="40000"/></FILTER>', 200)
        out = []
        for c in found:
            m = re.search(r"\(([\d.]+) ([\d.]+)", c["Geometry"]["WGS84"])
            if m and c.get("PhotoUrl"):
                out.append({"name": c.get("Name") or c.get("Description") or "Road camera", "lat": float(m[2]), "lon": float(m[1]), "image": c["PhotoUrl"] + ("?type=fullsize" if c.get("HasFullSizePhoto") else "")})
        return out


class Windy(Cameras):
    id, name, credit, homepage = "windy", "Windy webcams", "Webcams provided by windy.com", "https://www.windy.com/webcams"
    key, key_help = "API key", "Free, and covers the whole world. Create a key for webcams at api.windy.com/keys."
    kinds = ("beach,building,coast,port,square,river,landscape,village,airport,lake", "forest,indoor,mountain,observatory,sportArea,meteo", "city")
    # Road cameras that come straight from their owner as well.
    twins = {"trafikverket.se": "trafikverket", "londontraffic.org": "tfl"}

    async def read(self, http, place, key):
        # Asked for the nearest, Windy gives road cameras and little else, so views are asked for by kind.
        found = {}
        for kinds in self.kinds:
            answer = loads(await _get(http, f"https://api.windy.com/webcams/api/v3/webcams?nearby={place['lat']},{place['lon']},{self.reach}&include=images,location,urls,categories&limit=50&categoryOperation=or&categories={kinds}", headers={"x-windy-api-key": key}))
            found |= {w["webcamId"]: w for w in answer["webcams"] if w.get("status") == "active"}
        out = []
        for w in found.values():
            urls = w.get("urls") or {}
            twin = next((ours for host, ours in self.twins.items() if host in (urls.get("provider") or "")), None)
            out.append({"name": w["title"], "lat": w["location"]["latitude"], "lon": w["location"]["longitude"], "image": w["images"]["current"]["preview"], "page": urls.get("detail"),
                        "road": bool(twin) or any(c["id"] == "traffic" for c in w.get("categories") or []), "twin": twin})
        # Views before roads, as only so many are kept.
        return sorted(out, key=lambda c: c["road"])


# The addresses some lists give last only minutes, so those lists are read again before looking.
CAMERAS: dict[str, Cameras] = {c.id: c for c in (London(), Finland(), Singapore(), HongKong(), California(), Sweden(), Windy(), MapLinks())}
SHIPS = {30: "Fishing boat", 31: "Tug", 32: "Tug", 33: "Dredger", 34: "Diving vessel", 35: "Military", 50: "Pilot boat", 51: "Search and rescue", 52: "Tug", 53: "Port tender", 55: "Law enforcement"}
SHIP_GROUPS = {4: "Fast ferry", 6: "Passenger ship", 7: "Cargo ship", 8: "Tanker"}


def ships(found: list[dict], place, reach: float | None = None, most: int = 250) -> list[dict]:
    """Working ships only. A private boat (36, 37), or one that doesn't say what it is, may be somebody's home."""
    out = []
    for f in found:
        s, (lon, lat) = f["properties"], f["geometry"]["coordinates"][:2]
        kind = SHIPS.get(s.get("type")) or SHIP_GROUPS.get((s.get("type") or 0) // 10)
        if s.get("kind") != "vessel" or not kind:
            continue
        knots = s.get("sog") if (s.get("sog") or 0) < 102 else None  # 102.3 is how a ship says it doesn't know
        course = s.get("heading") if (s.get("heading") if s.get("heading") is not None else 511) < 360 else s.get("cog")
        out.append({"id": s["mmsi"], "name": plain(s.get("name") or "", 40) or None, "type": kind, "lat": lat, "lon": lon, "course": course if course is not None and course < 360 else None, "knots": knots,
                    "to": plain(s.get("destination") or "", 40) or None, "at": s.get("position_at"), "km": round(distance(place["lat"], place["lon"], lat, lon), 1)})
    return sorted((s for s in out if s["km"] <= (reach or SEA)), key=lambda s: ((s["knots"] or 0) < 0.7, s["km"]))[:most]


SEA = 40
# They ask every program to say where its makers can be reached. No other source is told this.
OPEN_WATERS = {"User-Agent": "krp.mk/0.1 (+https://github.com/xxkrpmkxx/krp.mk)"}
SHORT_LIVED = {"windy": 8 * MINUTE, "singapore": 5 * MINUTE}


class Places:
    def __init__(self, db: Database, secrets: Secrets, announce=lambda event: None):
        self.db, self.secrets, self.announce = db, secrets, announce
        self._found: dict[str, dict] = {}
        self._wake = asyncio.Event()
        self._sky: dict[str, tuple[float, dict]] = {}
        self._pictures: dict[str, tuple[float, bytes, str]] = {}
        self._failed: dict[tuple[str, str], int] = {}
        self.alarm = watch.Alarm(announce)

    # The list

    def all(self) -> list[dict]:
        rows = self.db.all("""SELECT p.*, (SELECT COUNT(*) FROM place_item i WHERE i.place=p.id AND i.first_seen > p.seen) AS fresh,
                                (SELECT title FROM place_item i WHERE i.place=p.id AND i.trust!='talk' ORDER BY at DESC LIMIT 1) AS latest FROM place p ORDER BY p.created""")
        return [self._place(r) | {"fresh": r["fresh"], "latest": r["latest"]} for r in rows]

    @staticmethod
    def _place(r) -> dict:
        return {k: r[k] for k in ("id", "name", "also", "region", "country", "lat", "lon", "timezone", "created", "seen")} | {"keep": bool(r["keep"]), "off": json.loads(r["off"]), "alarm": watch.rules(r["alarm"])}

    def get(self, id: str) -> dict | None:
        r = self.db.one("SELECT * FROM place WHERE id=?", (id,))
        return self._place(r) if r else None

    @property
    def keeping(self) -> bool:
        return self.db.one("SELECT 1 FROM place WHERE keep=1 LIMIT 1") is not None

    async def search(self, words: str) -> list[dict]:
        async with net.client() as http:
            found = loads(await _get(http, f"https://geocoding-api.open-meteo.com/v1/search?name={quote(words)}&count=20&language=en")).get("results", [])
        # Only places where people live: no streets, no buildings. The biggest first.
        towns = sorted((f for f in found if f.get("feature_code", "").startswith("PPL") and f.get("country_code")), key=lambda f: -(f.get("population") or 0))[:8]
        out = [{"id": f"{re.sub(r'[^a-z0-9]+', '-', fold(f['name'])).strip('-') or 'place'}-{f['id']}", "name": f["name"], "region": f.get("admin1"), "country": f["country_code"], "country_name": f.get("country"),
                "population": f.get("population") or None, "lat": round(f["latitude"], 4), "lon": round(f["longitude"], 4), "timezone": f.get("timezone")} for f in towns]
        # Only something found here can be watched, so it is always a town.
        self._found = dict(list((self._found | {p["id"]: p for p in out}).items())[-200:])
        return out

    async def add(self, id: str) -> dict | None:
        p = self._found.get(id)
        if p and not self.get(id):
            local = {}
            if language := LANGUAGE.get(p["country"]):
                # The name people there use: Göteborg, not Gothenburg.
                with contextlib.suppress(net.FetchError):
                    async with net.client() as http:
                        local = loads(await _get(http, f"https://geocoding-api.open-meteo.com/v1/get?id={id.rsplit('-', 1)[-1]}&language={language}"))
            name = local.get("name") or p["name"]
            with self.db.write() as c:
                c.execute("INSERT OR IGNORE INTO place (id,name,also,region,country,lat,lon,timezone,created,seen) VALUES (?,?,?,?,?,?,?,?,?,?)",
                          (id, name, p["name"] if p["name"] != name else None, local.get("admin1") or p["region"], p["country"], p["lat"], p["lon"], p["timezone"], now(), now()))
            self._wake.set()
        return self.get(id)

    def change(self, id: str, *, keep: bool | None = None, off: list[str] | None = None, seen: bool = False, alarm: dict | None = None):
        with self.db.write() as c:
            if alarm is not None:
                c.execute("UPDATE place SET alarm=? WHERE id=?", (json.dumps(alarm, ensure_ascii=False), id))
            if keep is not None:
                c.execute("UPDATE place SET keep=? WHERE id=?", (int(keep), id))
            if off is not None:
                off = sorted(set(off) & (SOURCES.keys() | CAMERAS.keys()))
                c.execute("UPDATE place SET off=? WHERE id=?", (json.dumps(off), id))
                for source in off:
                    c.execute("DELETE FROM place_item WHERE place=? AND source=?", (id, source))
                    c.execute("DELETE FROM place_state WHERE place=? AND source=?", (id, source))
            if seen:
                c.execute("UPDATE place SET seen=? WHERE id=?", (now(), id))
        self._wake.set()

    def remove(self, id: str):
        with self.db.write() as c:
            for table in ("place_item", "place_state"):
                c.execute(f"DELETE FROM {table} WHERE place=?", (id,))
            c.execute("DELETE FROM place WHERE id=?", (id,))

    # What is known about one

    def key(self, source: str) -> str | None:
        return self.secrets.headers(f"place:{SAME_KEY.get(source, source)}").get("key")

    def set_key(self, source: str, value: str | None):
        owner = SAME_KEY.get(source, source)
        self.secrets.set(f"place:{owner}", "key", value)
        with self.db.write() as c:
            c.executemany("DELETE FROM place_state WHERE source=?", [(s,) for s in (owner, *(k for k, v in SAME_KEY.items() if v == owner))])
        self._wake.set()

    def _sources(self, place) -> list[tuple[Source | Cameras, bool]]:
        return [(s, s.id not in place["off"]) for s in (*SOURCES.values(), *CAMERAS.values()) if s.fits(place)]

    def sources(self, place) -> list[dict]:
        states = {r["source"]: r for r in self.db.all("SELECT * FROM place_state WHERE place=?", (place["id"],))}
        counts = {r["source"]: r["n"] for r in self.db.all("SELECT source, COUNT(*) AS n FROM place_item WHERE place=? GROUP BY source", (place["id"],))}
        out = []
        for s, on in self._sources(place):
            r = states.get(s.id)
            camera = isinstance(s, Cameras)
            out.append({"id": s.id, "name": s.name, "camera": camera, "trust": None if camera else s.trust, "homepage": s.homepage, "terms": s.homepage if camera else s.terms, "on": on, "needs_key": s.key, "key_help": s.key_help,
                        "has_key": bool(s.key and self.key(s.id)), "read": r["read"] if r else None, "error": r["error"] if r else None, "count": len(json.loads(r["cameras"])) if camera and r else counts.get(s.id, 0)})
        return out

    def feed(self, id: str, group: str = "", before: str | None = None, limit: int = 60) -> list[dict]:
        where, args = "place=?", [id]
        if not group:
            # What happens, without every holiday picture.
            where += " AND (trust!='talk' OR kind='forum' OR crime=1)"
        elif group == "crime":
            where += " AND (kind='police' OR crime=1)"
        elif group in ("official", "media", "talk"):
            where += " AND trust=?"
            args.append(group)
        if before:
            where += " AND at<?"
            args.append(before)
        rows = self.db.all(f"SELECT id, source, kind, trust, title, text, url, by_whom AS by, at, first_seen, crime FROM place_item WHERE {where} ORDER BY at DESC LIMIT ?", (*args, limit))
        return [dict(r) | {"source_name": SOURCES[r["source"]].name if r["source"] in SOURCES else r["source"]} for r in rows]

    def cameras(self, place) -> list[dict]:
        out = []
        for r in self.db.all("SELECT source, cameras FROM place_state WHERE place=?", (place["id"],)):
            if r["source"] in CAMERAS:
                out += [c | {"source": r["source"], "credit": CAMERAS[r["source"]].credit} for c in json.loads(r["cameras"])]
        have = {c["source"] for c in out}
        # Those with a picture first, then views before roads, then the nearest.
        return sorted((c for c in out if c.get("twin") not in have), key=lambda c: (not c.get("image"), c.get("road", True), c["km"]))

    async def picture(self, place, camera: str) -> tuple[bytes, str]:
        c = next((c for c in self.cameras(place) if c["id"] == camera and c.get("image")), None)
        if not c:
            raise net.FetchError("There is no such camera here")
        kept = self._pictures.get(c["image"])
        if kept and time.monotonic() - kept[0] < 20:
            return kept[1], kept[2]
        async with net.client() as http:
            body = await _get(http, c["image"], most=6_000_000)
        kind = "image/jpeg" if body[:3] == b"\xff\xd8\xff" else "image/png" if body[:4] == b"\x89PNG" else "image/webp" if body[8:12] == b"WEBP" else None
        if not kind:
            raise net.FetchError("The camera didn't answer with a picture")
        self._pictures = dict(list(self._pictures.items())[-40:]) | {c["image"]: (time.monotonic(), body, kind)}
        return body, kind

    async def sky(self, place) -> dict:
        """Weather, aircraft and ships at this moment. Nothing of it is stored."""
        kept = self._sky.get(place["id"])
        if kept and time.monotonic() - kept[0] < 12:
            return kept[1]
        old = kept[1] if kept else {}
        out = {"at": now(), "planes": None, "weather": old.get("weather"), "weather_read": old.get("weather_read", 0), "ships": old.get("ships"), "ships_read": old.get("ships_read", 0)}
        rail = self.key("trafikverket") if place["country"] == "SE" else None
        async with net.client() as http:
            async def planes():
                found = loads(await _get(http, f"https://api.adsb.lol/v2/point/{place['lat']}/{place['lon']}/30"))["ac"]
                out["planes"] = [{"flight": (a.get("flight") or "").strip() or None, "type": a.get("t"), "lat": a["lat"], "lon": a["lon"], "track": a.get("track"), "height": None if a.get("alt_baro") in (None, "ground") else round(a["alt_baro"] * 0.3048), "ground": a.get("alt_baro") == "ground",
                                  "speed": round(a["gs"] * 1.852) if a.get("gs") is not None else None, "military": bool(a.get("dbFlags", 0) & 1), "emergency": a.get("squawk") in ("7500", "7600", "7700"), "km": round(distance(place["lat"], place["lon"], a["lat"], a["lon"]), 1)}
                                 for a in found if "lat" in a and "lon" in a]

            async def weather():
                if time.time() - out["weather_read"] < 15 * MINUTE:
                    return
                w = loads(await _get(http, f"https://api.open-meteo.com/v1/forecast?latitude={place['lat']}&longitude={place['lon']}&current=temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m,is_day&wind_speed_unit=ms&timezone=auto"))
                c = w["current"]
                out["weather"] = {"temperature": c["temperature_2m"], "code": c["weather_code"], "wind": c["wind_speed_10m"], "gusts": c["wind_gusts_10m"], "day": bool(c["is_day"]), "timezone": w["timezone"]}
                out["weather_read"] = time.time()
            async def sea():
                if time.time() - out["ships_read"] < 55:
                    return
                out["ships_read"], out["ships"] = time.time(), None
                up, side = SEA / 111.2, SEA / (111.2 * max(0.05, math.cos(math.radians(place["lat"]))))
                box = f"{place['lat'] - up:.3f},{max(-180, place['lon'] - side):.3f},{place['lat'] + up:.3f},{min(180, place['lon'] + side):.3f}"
                out["ships"] = ships(loads(await _get(http, f"https://ais.openwaters.io/v1/vessels?bbox={box}&max_age=30m", headers=OPEN_WATERS, most=8_000_000))["features"], place)
            async def rails():
                if rail:
                    out["trains"] = None
                    out["trains"] = await trains(http, rail, place)
            await asyncio.gather(planes(), weather(), sea(), rails(), return_exceptions=True)
        self._sky[place["id"]] = (time.monotonic(), out)
        return out

    # Reading

    async def run(self):
        while True:
            self._wake.clear()
            try:
                await self.round()
            except Exception:
                log.exception("A round over the places failed")
            try:
                # Without a place there is nothing to wait for but a new one.
                await asyncio.wait_for(self._wake.wait(), 20 if self.db.one("SELECT 1 FROM place LIMIT 1") else None)
            except TimeoutError:
                pass

    async def round(self):
        """Read what is due. Different sources at once, but one at a time from each."""
        due: dict[str, list[dict]] = {}
        states = {(r["place"], r["source"]): r["due"] for r in self.db.all("SELECT place, source, due FROM place_state")}
        for place in self.all():
            for s, on in self._sources(place):
                if on and (not s.key or self.key(s.id)) and states.get((place["id"], s.id), 0) <= time.time():
                    due.setdefault(s.id, []).append(place)

        async def queue(source, places):
            for i, place in enumerate(places):
                if i:
                    await asyncio.sleep(2)
                await self.read(source, place)
        await asyncio.gather(*(queue({**SOURCES, **CAMERAS}[id], places) for id, places in due.items()))

    async def read(self, source: Source | Cameras, place: dict):
        id, camera = place["id"], isinstance(source, Cameras)
        error, items, wait = None, [], SHORT_LIVED.get(source.id, DAY) if camera else source.every
        try:
            async with net.client() as http:
                items = await source.read(http, place, self.key(source.id) if source.key else None)
            self._failed.pop((id, source.id), None)
        except (net.FetchError, KeyError, ValueError, TypeError, AttributeError, IndexError) as problem:
            error = str(problem) if isinstance(problem, net.FetchError) else f"The answer has an unexpected shape ({type(problem).__name__})"
            n = self._failed[(id, source.id)] = self._failed.get((id, source.id), 0) + 1
            wait = max(getattr(problem, "retry_after", None) or 0, min(6 * HOUR, 5 * MINUTE * 2 ** min(n, 7)))
        if self.get(id) is None:
            return
        stamp, fresh, old = now(), [], None
        with self.db.write() as c:
            if camera:
                kept = [] if error else sorted(({"id": f"{source.id}-{i}", **x, "km": round(distance(place["lat"], place["lon"], x["lat"], x["lon"]), 1)} for i, x in enumerate(items) if web_link(x.get("image")) or web_link(x.get("page"))), key=lambda x: (x.get("road", True), x["km"]))
                kept = [x for x in kept if x["km"] <= source.reach][:60]
                old = c.execute("SELECT cameras, read FROM place_state WHERE place=? AND source=?", (id, source.id)).fetchone()
                c.execute("INSERT OR REPLACE INTO place_state (place,source,read,error,due,cameras) VALUES (?,?,?,?,?,?)", (id, source.id, (old["read"] if old else None) if error else stamp, error, time.time() + wait, old["cameras"] if error and old else json.dumps(kept, ensure_ascii=False)))
            else:
                old = c.execute("SELECT read FROM place_state WHERE place=? AND source=?", (id, source.id)).fetchone()
                known = {r["id"] for r in c.execute("SELECT id FROM place_item WHERE place=? AND source=?", (id, source.id))}
                for x in items:
                    text = x.get("text") or ""
                    if x["id"] not in known:
                        fresh.append({"source": source.id, "source_name": source.name, "kind": source.kind, "trust": source.trust, "title": x["title"], "text": text, "at": _time(x.get("at")) or stamp, "crime": about_crime(f"{x['title']} {text}"), "urgent": x.get("urgent")})
                    c.execute("""INSERT INTO place_item (place,source,id,kind,trust,title,text,url,by_whom,at,first_seen,crime) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                                 ON CONFLICT(place,source,id) DO UPDATE SET title=excluded.title, text=excluded.text, at=excluded.at, crime=excluded.crime""",
                              (id, source.id, x["id"], source.kind, source.trust, x["title"], text, web_link(x.get("url")), x.get("by"), _time(x.get("at")) or stamp, stamp, int(about_crime(f"{x['title']} {text}"))))
                if source.replace and not error:
                    marks = ",".join("?" * len(items))
                    c.execute(f"DELETE FROM place_item WHERE place=? AND source=? AND id NOT IN ({marks})", (id, source.id, *(x["id"] for x in items)))
                # What people wrote isn't kept for longer than it is news.
                c.execute("DELETE FROM place_item WHERE place=? AND trust='talk' AND at<?", (id, iso(datetime.now(UTC) - timedelta(days=14))))
                c.execute("DELETE FROM place_item WHERE place=? AND source!='police-uk' AND at<?", (id, iso(datetime.now(UTC) - timedelta(days=90))))
                c.execute("INSERT OR REPLACE INTO place_state (place,source,read,error,due,cameras) VALUES (?,?,?,?,?,'[]')", (id, source.id, (old["read"] if old else None) if error else stamp, error, time.time() + wait))
        self.announce({"type": "place", "source": f"place:{id}", "state": "done"})
        # The first reading is what had happened already, and no news. A warning that is in force is.
        if old is None or not old["read"]:
            fresh = [f for f in fresh if f["urgent"]]
        await self.alarm.tell(place, self.alarm.pick(place, fresh, self.get(id)["alarm"]))


def _time(value: str | None) -> str | None:
    if not value:
        return None
    try:
        at = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        try:
            at = parsedate_to_datetime(value)
        except ValueError:
            return None
    at = at if at.tzinfo else at.replace(tzinfo=UTC)
    # A clock that runs ahead must not pin something to the top.
    return iso(min(at, datetime.now(UTC)))


CRIME = re.compile(
    r"\b(mord(?!en\b|or)|mörda|dråp|skjut(en|na|it|ning|ningar|s)?\b|skottloss|skadesk|spräng(ning|d|t|dåd)|explosion|rån(ad|at|et|are|försök)?\b|knivsk|knivhugg|knivdåd|misshand|våldtäkt|inbrott|stöld|stulen|gängkrim|gängkonflikt|narkotika|brottsplats|gripen|gripna|gripits|"
    r"anhållen|anhållna|häktad|häktade|åtalad|åtalas|misstänkt brott|kidnapp|människorov|utpressning|bedrägeri|mordbrand|avspärr|polisinsats|"
    r"murder|homicide|manslaughter|shooting|gunman|gunfire|stabbing|stabbed|robbery|robbed|burglar|assault|kidnapp|arrested|suspect in|police say|police said|crime|arson|bombing)", re.I)


def about_crime(text: str) -> bool:
    return CRIME.search(text) is not None


ENCRYPTED = {"SE": "Rakel", "NO": "Nødnett", "DK": "SINE", "FI": "Virve", "DE": "BOS-Digitalfunk", "GB": "Airwave"}


def channels(place: dict) -> list[dict]:
    """What is in the air around a town that anyone may receive. The law on listening differs between countries."""
    america = -170 < place["lon"] < -30
    out = [("118–137 MHz", "Aircraft and towers", "AM voice. Every airport has its own channel."), ("156.8 MHz", "Ships, channel 16", "Calls and distress, near water."), ("1090 MHz", "Aircraft positions", "The same signals that draw the radar here."),
           ("161.975 and 162.025 MHz", "Ship positions (AIS)", "Data, near water."), ("400–406 MHz", "Weather balloons", "Usually sent up around 00 and 12 UTC."), ("144–148 MHz" if america else "144–146 MHz", "Radio amateurs, 2 m", "Local talk through repeaters."), ("145.8 MHz", "Space station", "A few minutes at a time, when it passes.")]
    if america:
        out += [("162.4–162.55 MHz", "Weather radio", "Round the clock in the US and Canada."), ("462–467 MHz", "Walkie-talkies (FRS and GMRS)", "Shops, families, building sites.")]
    elif 25 < place["lat"] and -30 < place["lon"] < 45:
        out += [("446.0–446.2 MHz", "Walkie-talkies (PMR446)", "Shops, families, building sites.")]
    if name := ENCRYPTED.get(place["country"]):
        out.append(("380–400 MHz", f"Police and rescue ({name})", "Encrypted. It can't be listened to, here or anywhere else."))
    return [{"where": a, "name": b, "text": c} for a, b, c in out]


def links(place: dict) -> list[dict]:
    q, at = quote(f'"{place["name"]}"'), f"{place['lat']},{place['lon']}"
    out = [("X, newest first", f"https://x.com/search?q={q}&f=live"), ("Reddit, newest first", f"https://www.reddit.com/search/?q={q}&sort=new"), ("YouTube, live now", f"https://www.youtube.com/results?search_query={quote(place['name'] + ' live')}&sp=EgJAAQ%253D%253D"),
           ("Google News", f"https://news.google.com/search?q={q}"), ("Webcams on Windy", f"https://www.windy.com/-Webcams/webcams?{at},11"), ("Aircraft on a map", f"https://globe.adsb.lol/?lat={place['lat']}&lon={place['lon']}&zoom=10")]
    if place["country"] == "SE":
        out.insert(2, ("Flashback, current crimes", "https://www.flashback.org/f249"))
    if place["country"] in ("US", "CA", "AU"):
        out.append(("Police scanners on Broadcastify", "https://www.broadcastify.com/listen/"))
    return [{"name": n, "url": u} for n, u in out]
