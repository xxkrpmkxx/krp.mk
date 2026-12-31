"""Watching a town: what is read, what is kept, and what is refused."""

import asyncio
import json
from datetime import UTC, datetime, timedelta

import pytest

from krpmk import net, places
from krpmk.places import SOURCES, SWEDEN, Places, about_crime, mentions, said, threads

TOWN = {"id": "demoville-1", "name": "Göteborg", "also": "Gothenburg", "region": "Västra Götalands län", "country": "SE", "lat": 57.7, "lon": 11.97, "timezone": "Europe/Stockholm", "off": []}


@pytest.fixture
def answers(monkeypatch):
    """Answers by the start of the address; what isn't here is out of reach."""
    given, asked = {}, []

    async def fetch(http, url, *, validators=None, max_bytes=0, headers=None):
        asked.append((url, headers))
        for start, body in given.items():
            if url.startswith(start):
                return net.Response(body if isinstance(body, bytes) else json.dumps(body).encode(), {})
        raise net.FetchError("The source answered 503")
    monkeypatch.setattr(net, "fetch", fetch)
    given["asked"] = asked
    return given


@pytest.fixture
def watching(client, answers):
    with client.db.write() as c:
        c.execute("INSERT INTO place (id,name,also,region,country,lat,lon,timezone,created,seen) VALUES (?,?,?,?,?,?,?,?,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')", [TOWN[k] for k in ("id", "name", "also", "region", "country", "lat", "lon", "timezone")])
    client.places = client.app.state.places
    client.read = lambda source: asyncio.run(client.places.read({**SOURCES, **places.CAMERAS}[source], client.places.get(TOWN["id"])))
    return client


def test_names():
    assert mentions("Skjutning i Göteborgs centrum", "Göteborg") and mentions("i göteborg.", "Göteborg")
    assert not mentions("Göteborgare", "Göteborg") and not mentions("Lundin", "Lund")


def test_crime_words():
    for yes in ("Man skjuten i natt", "Rån mot butik", "Two arrested after stabbing", "Misstänkt mordbrand"):
        assert about_crime(yes), yes
    for no in ("Skjutfältet stängt", "Från Rånäs till stan", "Skolan får nytt tak", "Morden design"):
        assert not about_crime(no), no


def test_posts():
    assert said("Look at this https://example.org/x") is None
    assert said("Something happened by the bridge https://example.org/x") == "Something happened by the bridge"
    assert said(" ".join(f"#tag{i}" for i in range(9)) + " words that are long enough") is None


PAGE = '''<td id="td_title_1" title=""><a href="/t1" id="thread_title_1">DEMO Göteborg &amp; mer</a> <span onclick="window.open('/u9')">somebody</span></td><td class="td_last_post text-right"> <div> Idag <span class="time">20:03</span></div></td><td> 2&nbsp;532 svar </td>
<td id="td_title_2"><a href="/t2" id="thread_title_2">Annan stad</a><td class="td_last_post"><div> Igår <span class="time">09:10</span></td>
<td id="td_title_3"><a href="/t3" id="thread_title_3">Ingen tid</a>'''


def test_forum_titles():
    found = threads(PAGE, datetime(2026, 12, 30, 21, 0, tzinfo=SWEDEN))
    assert found == [{"id": "t1", "title": "DEMO Göteborg & mer", "url": "https://www.flashback.org/t1", "at": "2026-12-30T19:03:00Z", "text": "Latest of 2532 replies"}, {"id": "t2", "title": "Annan stad", "url": "https://www.flashback.org/t2", "at": "2026-12-29T08:10:00Z", "text": ""}]


def test_only_towns_can_be_watched(client, answers):
    answers["https://geocoding-api.open-meteo.com/v1/search"] = {"results": [
        {"id": 5, "name": "Gothenburg", "feature_code": "PPL", "country_code": "US", "population": 3514, "latitude": 40.9, "longitude": -100.1},
        {"id": 6, "name": "Gothenburg City Airport", "feature_code": "AIRP", "country_code": "SE", "latitude": 57.7, "longitude": 11.9},
        {"id": 7, "name": "Gothenburg", "feature_code": "PPLA", "country_code": "SE", "population": 608462, "latitude": 57.7, "longitude": 11.9, "admin1": "Västra Götaland County", "timezone": "Europe/Stockholm"}]}
    answers["https://geocoding-api.open-meteo.com/v1/get"] = {"name": "Göteborg", "admin1": "Västra Götalands län"}
    found = client.get("/api/places/search", params={"q": "gothenburg"}).json()
    assert [f["country"] for f in found] == ["SE", "US"]
    assert client.post("/api/places", json={"id": "somebodys-street-1"}).status_code == 404
    p = client.post("/api/places", json={"id": found[0]["id"]}).json()
    assert (p["name"], p["also"], p["region"], p["keep"]) == ("Göteborg", "Gothenburg", "Västra Götalands län", True)
    assert client.app.state.places.keeping
    client.patch(f"/api/places/{p['id']}", json={"keep": False})
    assert not client.app.state.places.keeping


def test_police(watching, answers):
    event = lambda id, at, text: {"id": id, "datetime": "2026-12-30 9:59:45 +01:00", "name": f"30 december, Rån, {at}", "summary": text, "url": "/aktuellt/1", "type": "Rån", "location": {"name": at, "gps": "57,11"}}
    answers["https://polisen.se/api/events"] = [event(1, "Göteborg", "DEMO"), event(2, "Västra Götalands län", "DEMO i Borås"), event(3, "Västra Götalands län", "DEMO nära Göteborg")]
    watching.read("police-se")
    feed = watching.get(f"/api/places/{TOWN['id']}/feed", params={"group": "crime"}).json()
    assert sorted(i["title"] for i in feed) == ["Rån, Göteborg", "Rån, Västra Götalands län"]
    assert feed[0]["at"] == "2026-12-30T08:59:45Z" and feed[0]["trust"] == "official" and feed[0]["url"] == "https://polisen.se/aktuellt/1"


def test_posts_that_are_not_for_outsiders_stay_out(watching, answers):
    post = lambda n, labels=(), **more: {"uri": f"at://x/app.bsky.feed.post/{n}", "indexedAt": "2099-01-01T00:00:00Z", "author": {"handle": "demo.example", "labels": [{"val": v} for v in labels]}, "record": {"text": f"DEMO something happened in Göteborg {n}", **more}}
    answers["https://api.bsky.app/"] = {"posts": [post(1), post(2, ["!no-unauthenticated"]), post(3, ["porn"]), post(4, reply={}), post(5, reply={"parent": 1}), post(6, ["bot"])]}
    watching.read("bluesky")
    feed = watching.get(f"/api/places/{TOWN['id']}/feed", params={"group": "talk"}).json()
    assert {i["title"][-1] for lead in feed for i in (lead, *lead["also"])} == {"1", "4", "6"}
    assert all(i["at"][:19] <= datetime.now(UTC).isoformat()[:19] for i in feed)  # a clock that is ahead doesn't pin a post to the top
    assert watching.get(f"/api/places/{TOWN['id']}/feed").json() == []


def test_a_failure_is_told_and_keeps_what_there_was(watching, answers):
    answers["https://www.bing.com/news"] = b'<rss version="2.0"><channel><item><title>DEMO Gothenburg</title><link>http://www.bing.com/news/apiclick.aspx?url=https%3a%2f%2fexample.org%2fa</link><pubDate>Tue, 29 Dec 2026 10:00:00 GMT</pubDate></item><item><title>Elsewhere</title><link>https://example.org/b</link></item></channel></rss>'
    watching.read("news")
    del answers["https://www.bing.com/news"]
    watching.read("news")
    page = watching.get(f"/api/places/{TOWN['id']}").json()
    source = next(s for s in page["sources"] if s["id"] == "news")
    assert source["error"] == "The source answered 503" and source["count"] == 1 and source["read"]
    item = watching.get(f"/api/places/{TOWN['id']}/feed").json()[0]
    assert (item["url"], item["by"]) == ("https://example.org/a", "example.org")


def test_keys_are_used_and_never_given_back(watching, answers, monkeypatch):
    assert watching.put("/api/places/key/news", json={"value": "x"}).status_code == 404
    assert watching.put("/api/places/key/windy", json={"value": "DEMO-KEY"}).status_code == 200
    answers["https://api.windy.com/"] = {"webcams": [{"webcamId": 1, "title": "DEMO harbour", "status": "active", "location": {"latitude": 57.71, "longitude": 11.97}, "images": {"current": {"preview": "https://images.example.org/1.jpg"}}, "urls": {"detail": "https://www.windy.com/webcams/1"}}, {"webcamId": 2, "title": "DEMO far", "status": "active", "location": {"latitude": 50, "longitude": 11}, "images": {"current": {"preview": "https://images.example.org/2.jpg"}}}]}
    watching.read("windy")
    assert answers["asked"][-1][1] == {"x-windy-api-key": "DEMO-KEY"} and "DEMO-KEY" not in answers["asked"][-1][0]
    r = watching.get(f"/api/places/{TOWN['id']}")
    assert [c["name"] for c in r.json()["cameras"]] == ["DEMO harbour"] and "DEMO-KEY" not in r.text
    # Pictures only from the list, and only pictures.
    answers["https://images.example.org/1.jpg"] = b"\xff\xd8\xff DEMO"
    ok = watching.get(f"/api/places/{TOWN['id']}/camera/windy-0")
    assert ok.status_code == 200 and ok.headers["content-type"] == "image/jpeg"
    assert watching.get(f"/api/places/{TOWN['id']}/camera/windy-9").status_code == 502
    watching.places._pictures.clear()
    answers["https://images.example.org/1.jpg"] = b"<svg onload=alert(1)>"
    assert watching.get(f"/api/places/{TOWN['id']}/camera/windy-0").status_code == 502


def test_swedish_cameras_and_reddit(watching, answers, monkeypatch):
    sent = []

    async def posted(http, url, *, content, headers):
        sent.append((url, content, headers))
        return json.dumps({"access_token": "T"} if "reddit" in url else {"RESPONSE": {"RESULT": [{"Camera": [{"Name": "DEMO road", "PhotoUrl": "https://example.org/c.jpg", "Geometry": {"WGS84": "POINT (11.98 57.72)"}}]}]}}).encode()
    monkeypatch.setattr(places, "_post", posted)
    watching.put("/api/places/key/trafikverket", json={"value": "k'\"<x"})
    watching.read("trafikverket")
    assert b"&lt;x" in sent[0][1]
    assert watching.get(f"/api/places/{TOWN['id']}").json()["cameras"][0]["name"] == "DEMO road"
    watching.put("/api/places/key/reddit", json={"value": "id:secret"})
    answers["https://oauth.reddit.com/search"] = {"data": {"children": [{"data": {"name": "t3_1", "title": "DEMO what happened in Göteborg", "permalink": "/r/demo/1", "subreddit": "demo", "created_utc": 1798600000, "over_18": False}}, {"data": {"name": "t3_2", "title": "Göteborg", "permalink": "/r/demo/2", "subreddit": "demo", "created_utc": 1798600000, "over_18": True}}]}}
    watching.read("reddit")
    assert [i["by"] for i in watching.get(f"/api/places/{TOWN['id']}/feed", params={"group": "talk"}).json()] == ["r/demo"]


def test_views_come_first_and_road_cameras_only_once(watching, answers, monkeypatch):
    cam = lambda n, title, kind, provider: {"webcamId": n, "title": title, "status": "active", "location": {"latitude": 57.7 + n / 1000, "longitude": 11.97}, "images": {"current": {"preview": f"https://images.example.org/{n}.jpg"}}, "categories": [{"id": kind}], "urls": {"provider": provider}}
    answers["https://api.windy.com/"] = {"webcams": [cam(1, "DEMO road", "traffic", "https://www.trafikverket.se/x"), cam(2, "DEMO other road", "traffic", "https://example.org/"), cam(3, "DEMO harbour", "port", None)]}
    names = lambda: [c["name"] for c in watching.get(f"/api/places/{TOWN['id']}").json()["cameras"]]
    watching.put("/api/places/key/windy", json={"value": "k"})
    watching.read("windy")
    assert names() == ["DEMO harbour", "DEMO road", "DEMO other road"]

    async def posted(http, url, *, content, headers):
        return json.dumps({"RESPONSE": {"RESULT": [{"Camera": [{"Name": "DEMO own", "PhotoUrl": "https://example.org/c.jpg", "HasFullSizePhoto": True, "Geometry": {"WGS84": "POINT (11.98 57.72)"}}]}]}}).encode()
    monkeypatch.setattr(places, "_post", posted)
    watching.put("/api/places/key/trafikverket", json={"value": "k"})
    watching.read("trafikverket")
    assert names() == ["DEMO harbour", "DEMO other road", "DEMO own"]


def test_turning_off_and_leaving_forgets(watching, answers):
    answers["https://www.flashback.org/f"] = PAGE.encode("latin-1")
    slept = []
    real = asyncio.sleep
    async def nap(s): slept.append(s); await real(0)
    asyncio.sleep = nap
    try:
        watching.read("flashback")
        watching.read("flashback")
    finally:
        asyncio.sleep = real
        SOURCES["flashback"]._pages.clear()
    assert slept == [6, 6]  # two lists, visited once for all towns, with the pause the forum asks for
    url = f"/api/places/{TOWN['id']}"
    feed = watching.get(url + "/feed").json()
    assert len(feed) == 1 and "somebody" not in json.dumps(feed)
    watching.patch(url, json={"off": ["flashback", "nonsense"]})
    assert watching.get(url).json()["off"] == ["flashback"] and watching.get(url + "/feed").json() == []
    assert watching.delete(url).status_code == 200 and watching.get(url).status_code == 404


def test_ships_but_not_private_boats(watching, answers):
    ship = lambda n, sort, **more: {"geometry": {"coordinates": [11.9, 57.69]}, "properties": {"kind": "vessel", "mmsi": n, "name": f"DEMO {n}", "type": sort, "sog": 0, **more}}
    far = ship(9, 70) | {"geometry": {"coordinates": [11.0, 57.0]}}
    answers["https://ais.openwaters.io/"] = {"features": [ship(1, 70), ship(2, 37), ship(3, 36), ship(4, None), ship(5, 60, sog=12.5, heading=511, cog=90, destination="DEMOPORT"), ship(6, 35, sog=102.3, heading=0), ship(7, 70, kind="aton"), far]}
    found = watching.get(f"/api/places/{TOWN['id']}/sky").json()
    assert [(s["name"], s["type"], s["knots"], s["course"]) for s in found["ships"]] == [("DEMO 5", "Passenger ship", 12.5, 90), ("DEMO 1", "Cargo ship", 0, None), ("DEMO 6", "Military", None, 0)]
    told = [url for url, headers in answers["asked"] if "github.com" in str(headers)]
    assert len(told) == 1 and told[0].startswith("https://ais.openwaters.io/")
    assert found["planes"] is None  # one that doesn't answer doesn't take the others with it


def test_accidents_and_trains_share_the_camera_key(watching, answers, monkeypatch):
    began = datetime.now(UTC).replace(microsecond=0) - timedelta(hours=1)

    def deviation(n, kind, **more):
        return {"Id": f"d{n}", "MessageType": "Olycka", "MessageTypeValue": kind, "MessageCode": "Olycka", "RoadNumber": "E6", "Message": f"DEMO {n}", "StartTime": began.isoformat(), "EndTime": began.isoformat(), **more}
    replies = {
        "Situation": [{"Deviation": [deviation(1, "Accident"), deviation(2, "MaintenanceWorks"), deviation(3, "Accident", StartTime="2999-01-01T00:00:00.000+01:00"), deviation(4, "RoadOrCarriagewayOrLaneManagement", SeverityCode=2), deviation(5, "RoadOrCarriagewayOrLaneManagement", SeverityCode=5)]}],
        "TrainPosition": [{"Train": {"OperationalTrainNumber": n, "AdvertisedTrainNumber": n}, "Position": {"WGS84": "POINT (11.98 57.72)"}, "TimeStamp": "2026-01-02T10:00:00.000+01:00", "Bearing": 74, "Speed": -1} for n in ("101", "9")],
        "TrainStation": [{"LocationSignature": "Dm", "AdvertisedLocationName": "Demotown"}],
        "TrainAnnouncement": [{"AdvertisedTrainIdent": "101", "ToLocation": [{"LocationName": "Dm"}], "ProductInformation": [{"Description": "DEMO train"}]}],
    }

    async def posted(http, url, *, content, headers):
        what = next(k for k in replies if f'objecttype="{k}"'.encode() in content)
        return json.dumps({"RESPONSE": {"RESULT": [{what: replies[what]}]}}).encode()
    monkeypatch.setattr(places, "_post", posted)
    monkeypatch.setattr(places, "STATIONS", {})
    url = f"/api/places/{TOWN['id']}"
    assert "trains" not in watching.get(url + "/sky").json()
    watching.put("/api/places/key/trafikverket", json={"value": "k"})
    assert all(s["has_key"] for s in watching.get(url).json()["sources"] if s["id"].startswith("trafikverket"))
    watching.read("trafikverket-roads")
    found = watching.get(url + "/feed", params={"group": "official"}).json()
    assert sorted(i["text"][:6] for i in found) == ["DEMO 1", "DEMO 5"] and found[0]["title"] == "Olycka: E6" and found[0]["at"] == places.iso(began)
    watching.places._sky.clear()
    trains = watching.get(url + "/sky").json()["trains"]
    assert [(t["number"], t["to"], t["kind"], t["speed"]) for t in trains] == [("101", "Demotown", "DEMO train", None), ("9", None, None, None)]
