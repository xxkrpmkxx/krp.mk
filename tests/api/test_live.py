"""What moves, what is told about it, and when somebody is woken up."""

import asyncio
import json
from datetime import UTC, datetime, timedelta

import pytest
from test_places import TOWN, answers, watching  # noqa: F401

from krpmk import live, places, watch
from krpmk.models import iso

NOW = datetime.now(UTC).replace(microsecond=0)
ago = lambda hours: iso(NOW - timedelta(hours=hours))


def test_military_and_emergencies(watching, answers):
    craft = lambda hex, **more: {"hex": hex, "flight": "DEMO1 ", "lat": 55.0, "lon": 19.0, "alt_baro": 1000, "gs": 100, "track": 90, "dbFlags": 1, **more}
    answers["https://api.adsb.lol/v2/mil"] = {"ac": [craft("a"), craft("b", alt_baro="ground"), {"hex": "c"}]}
    answers["https://api.adsb.lol/v2/sqk/7700"] = {"ac": [craft("d", dbFlags=0, squawk="7700")]}
    answers["https://api.adsb.lol/v2/sqk/7500"] = {"ac": []}
    found = watching.get("/api/live/plane").json()
    assert [(f["id"], f["category"], f["course"]) for f in found] == [("live:plane:a", "military", 90), ("live:plane:d", "emergency", 90)]
    one = watching.get("/api/entity/live:plane:d").json()
    assert "emergency code 7700" in one["title"] and one["provenance"][0]["attribution"] == "adsb.lol" and one["how"]
    assert watching.get("/api/related/live:plane:d").json() == []
    assert watching.get("/api/entity/live:plane:zz").status_code == 404
    assert watching.get("/api/live/nonsense").status_code == 404


def test_a_silent_source_is_told_and_old_positions_go(watching, answers):
    assert watching.get("/api/live/plane").json() == []
    said = next(s for s in watching.get("/api/live").json() if s["kind"] == "plane")
    assert said["error"] and said["read"] is None


def test_gps_trouble_needs_several_aircraft():
    layer = live.Jamming()
    craft = lambda nac, **more: {"alt_baro": 9000, "type": "adsb_icao", "version": 2, "nac_p": nac, "nic": 8, **more}
    assert layer.lost(craft(0)) is True and layer.lost(craft(9)) is False
    assert layer.lost(craft(9, alt_baro="ground")) is None and layer.lost(craft(9, type="mlat")) is None and layer.lost({"alt_baro": 1}) is None
    import time
    layer.heard = {(27, 6): {str(i): (time.time(), i < 3) for i in range(10)}, (28, 6): {"1": (time.time(), True), "2": (time.time(), True)}, (29, 6): {str(i): (time.time() - 13 * 3600, True) for i in range(9)}}
    found = layer.squares()
    assert [f["title"] for f in found] == ["3 of 10 aircraft lost GPS"] and found[0]["status"] == "calculated"


def test_outages(watching, answers):
    end = NOW.timestamp()
    event = lambda land, source, start, last: {"location": f"country/{land}", "start": int(end - start * 3600), "duration": int(last * 3600), "datasource": source}
    answers["https://api.ioda."] = {"data": [event("GE", "bgp", 5, 1), event("GE", "ping-slash24", 5, 2), event("NG", "bgp", 9, 1), event("NE", "bgp", 6, 6), event("NE", "merit-nt", 6, 6), event("LS", "bgp", 24 * 20, 24 * 20)]}
    found = watching.get("/api/live/outage").json()
    assert {f["country"] for f in found} == {"GE", "NE"}  # one measurement alone is nothing, and neither is one that never ends


ROW = "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n"


def test_fires_and_their_key(watching, answers):
    assert watching.get("/api/live/fire").json() == [] and not answers["asked"]
    at = NOW - timedelta(hours=2)
    row = lambda lat, power, sure="n", when=at: f"{lat},12.0,330,0.4,0.4,{when:%Y-%m-%d},{when.hour * 100 + when.minute},N20,VIIRS,{sure},2.0NRT,290,{power},D\n"
    answers["https://firms."] = (ROW + row(57.71, 5) + row(57.72, 20) + row(57.71, 900, "l") + row(57.71, 900, when=NOW - timedelta(hours=30))).encode()
    watching.put("/api/places/key/firms", json={"value": "DEMOKEY"})
    r = watching.get("/api/live/fire")
    assert "DEMOKEY" not in r.text + watching.get("/api/live").text
    assert [(f["lat"], f["facts"]) for f in r.json()] == [(57.72, [["Heat given off", "50 MW together"], ["Hot spots", "4"]])]  # two satellites give the same answer here
    watching.read("firms")
    assert watching.get(f"/api/places/{TOWN['id']}/feed", params={"group": "official"}).json()[0]["title"].startswith("Heat seen from space")
    answers["https://firms."] = b"Invalid MAP_KEY."
    watching.put("/api/places/key/firms", json={"value": "WRONG"})
    watching.get("/api/live/fire")
    assert next(s for s in watching.get("/api/live").json() if s["kind"] == "fire")["error"] == "The key was not accepted"


def report(source, trust, title, hours=1, **more):
    return {"source": source, "source_name": source, "trust": trust, "kind": {"police-se": "police", "flashback": "forum"}.get(source, "news"), "title": title, "text": "", "at": ago(hours), "crime": 1, "id": title, "url": None, **more}


def test_one_event_is_one_story():
    items = [report("flashback", "talk", "Göteborg: skottlossning på Hisingen vid Backaplan"), report("news", "media", "Skottlossning vid Backaplan på Hisingen i Göteborg", 2), report("news", "media", "Ny badplats öppnar vid Backaplan", 3),
             report("news", "media", "Skottlossning på Hisingen vid Backaplan", 90), report("police-se", "official", "Rån, Göteborg", 1), report("police-se", "official", "Rån, Göteborg", 2)]
    told = watch.stories(items, "Göteborg")
    assert [(s["trust"], len(s["also"])) for s in told] == [("media", 1), ("media", 0), ("media", 0), ("official", 0), ("official", 0)]
    assert told[0]["also"][0]["trust"] == "talk"


def test_what_is_worth_a_notification():
    want = watch.rules(None)
    assert watch.reason(report("news", "media", "Man skjuten till döds"), want) == "Serious"
    assert watch.reason(report("flashback", "talk", "Man skjuten till döds"), want) is None  # nobody has checked it
    assert watch.reason(report("news", "media", "Cykelstöld i centrum"), want) is None
    assert watch.reason(report("news", "media", "Cykelstöld i centrum"), want | {"crime": True}) == "Crime"
    assert watch.reason(report("flashback", "talk", "Vad händer i Majorna?"), want | {"words": ["majorna"]}) == "“majorna”"


def test_alarms(watching, answers, monkeypatch):
    said = []

    async def say(title, text, urgent=False): said.append((title, text, urgent))
    monkeypatch.setattr(watching.places.alarm, "say", say)
    news = lambda *titles: ('<rss version="2.0"><channel>' + "".join(f"<item><title>{t}</title><link>https://example.org/{abs(hash(t))}</link><pubDate>{NOW - timedelta(hours=1):%a, %d %b %Y %H:%M:%S} GMT</pubDate></item>" for t in titles) + "</channel></rss>").encode()
    answers["https://www.bing.com/news"] = news("Mord i Göteborg igår")
    watching.read("news")
    assert said == []  # what had already happened when the town was added
    answers["https://www.bing.com/news"] = news("Mord i Göteborg igår", "Explosion i trapphus på Hisingen, Göteborg", "Explosion på Hisingen i trapphus i Göteborg", "Ny park i Göteborg")
    watching.read("news")
    assert len(said) == 1 and said[0][0].startswith("Göteborg: Explosion")  # one event, one tap
    watching.read("news")
    assert len(said) == 1
    url = f"/api/places/{TOWN['id']}"
    assert watching.patch(url, json={"alarm": {"serious": False, "crime": False, "words": ["park"]}}).json()["alarm"]["words"] == ["park"]
    assert watching.patch(url, json={"alarm": {"words": ["ab"]}}).status_code == 422
    answers["https://www.bing.com/news"] = news("Mord vid Götaplatsen i Göteborg", "Parkering dyrare i Göteborg")
    watching.read("news")
    assert [s[0] for s in said[1:]] == ["Göteborg: Parkering dyrare i Göteborg"]


def test_nothing_from_outside_reaches_a_shell_or_becomes_markup(monkeypatch):
    ran = []

    class Done:
        async def wait(self): return 0

    async def run(*command, **_):
        ran.append(command)
        return Done()
    monkeypatch.setattr(watch.shutil, "which", lambda _: "/usr/bin/notify-send")
    monkeypatch.setattr(asyncio, "create_subprocess_exec", run)
    asyncio.run(watch.Alarm(None).say("--help; rm", "<b>x</b> & y"))
    assert ran[0][-3:] == ("--", "--help; rm", "&lt;b&gt;x&lt;/b&gt; &amp; y")


def test_public_warnings(watching, answers, monkeypatch):
    said = []

    async def say(title, text, urgent=False): said.append((title, urgent))
    monkeypatch.setattr(watching.places.alarm, "say", say)
    warning = lambda n, area, **more: {"identifier": f"i{n}", "incidents": f"v{n}", "status": "Actual", "msgType": "Alert", "sent": (NOW - timedelta(minutes=5)).isoformat(), "info": [{"language": "sv-SE", "event": "VMA", "description": f"DEMO {n}", "area": [{"areaDesc": area}]}], **more}
    answers["https://vmaapi.sr.se/"] = {"alerts": [warning(1, "Västra Götalands län"), warning(2, "Skåne län"), warning(3, "Göteborgs kommun", msgType="Cancel", info=None), warning(4, "Hela landet"), warning(5, "Göteborg", status="Test")]}
    watching.read("vma")
    assert sorted(i["text"] for i in watching.get(f"/api/places/{TOWN['id']}/feed").json()) == ["DEMO 1", "DEMO 4"]
    assert len(said) == 2 and all(urgent for _, urgent in said)  # in force right now, so told even the first time


def test_the_day_against_the_usual(watching):
    def put(n, hours):
        with watching.db.write() as c:
            c.execute("INSERT INTO place_item (place,source,id,kind,trust,title,text,at,first_seen,crime) VALUES (?,'police-se',?,'police','official',?,'',?,?,1)", (TOWN["id"], f"{n}", f"DEMO {n}", ago(hours), ago(hours)))
    for n in range(6):
        put(n, 2)
    url = f"/api/places/{TOWN['id']}/today"
    assert watching.get(url).json()["counts"] == [{"kind": "police", "name": "police reports", "count": 6, "usual": None, "unusual": False}]  # too early to say
    for n in range(10):
        put(100 + n, 25 + n * 24)
    assert watching.get(url).json()["counts"][0] | {"usual": 1} == {"kind": "police", "name": "police reports", "count": 6, "usual": 1, "unusual": True}
