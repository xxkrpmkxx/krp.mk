"""The API: what the interface relies on, and what it must never do."""

import asyncio
import json
import stat

import pytest

from krpmk import net
from krpmk.connectors.custom import CustomConfig
from krpmk.ingest import Ingest


def add(client, content='[{"title":"DEMO secret","lat":59.3,"lon":18.1,"date":"2026-12-01"}]', **config):
    r = client.post("/api/sources", json={"config": {"name": "Mine", "type": "json"} | config, "content": content})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_only_its_own_page_may_ask(client):
    assert client.get("/api/status", headers={"Host": "evil.example"}).status_code == 421
    assert client.get("/api/status", headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/status", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.post("/api/collections", json={"title": "x"}, headers={"X-KRPMK": ""}).status_code == 403
    policy = client.get("/api/status").headers["content-security-policy"]
    assert "frame-ancestors 'none'" in policy and "script-src 'self'" in policy and "unsafe-eval'" not in policy.replace("wasm-unsafe-eval'", "")


def test_status_and_search(client):
    s = client.get("/api/status").json()
    assert s["counts"]["satellite"] == 5 and s["hardware"] == []
    assert client.get("/api/search", params={"q": "demo stat"}).json()[0]["id"] == "sat:25544"
    assert client.get("/api/search", params={"q": "339999"}).json()[0]["id"] == "sat:339999"
    assert client.get("/api/search", params={"q": "sweden"}).json()[0]["id"] == "country:SE"
    assert client.get("/api/search", params={"q": '" OR 1=1 --'}).status_code == 200
    assert client.get("/api/search", params={"q": '"'}).json() == []


def test_entity_says_where_it_comes_from(client):
    e = client.get("/api/entity/sat:339999").json()
    assert [p["id"] for p in e["provenance"]] == ["celestrak", "satnogs-satellites", "satnogs-transmitters"]
    assert all(p["license"] and p["attribution"] for p in e["provenance"]) and e["why"] and "not telemetry" in e["how"]
    link = client.db.one("SELECT id FROM entity WHERE kind='advisory'")["id"]
    a = client.get(f"/api/entity/{link}").json()  # its id has slashes in it
    assert "alert(1)" not in a["summary"] and a["data"]["cves"] == ["CVE-2010-0001"]
    assert client.get("/api/entity/nothing").status_code == 404


def test_threads_lead_somewhere(client):
    link = client.db.one("SELECT id FROM entity WHERE kind='advisory'")["id"]
    assert client.get(f"/api/related/{link}").json()[0]["items"][0]["id"] == "cve:CVE-2010-0001"
    back = [i["id"] for g in client.get("/api/related/cve:CVE-2010-0001").json() for i in g["items"]]
    assert link in back and "cve:CVE-2026-100001" in back
    reasons = [g["reason"] for g in client.get("/api/related/sat:100002").json()]
    assert "Catalogued under the same launch" in reasons
    coop = client.get("/api/related/incident:coop-sweden-kaseya-2021").json()
    assert any("retail" in g["reason"] for g in coop)


def test_discovery_does_not_repeat_and_mixes(client):
    a = client.get("/api/discover", params={"seed": 5, "limit": 20}).json()
    b = client.get("/api/discover", params={"seed": 5, "limit": 20, "offset": 20}).json()
    ids = [c["id"] for c in a["items"] + b["items"]]
    assert len(ids) == len(set(ids)) == 40
    kinds = [c["kind"] for c in a["items"]]
    assert len(set(kinds)) >= 5 and all(c["why"] and c["how"] for c in a["items"])
    assert all(kinds[i] != kinds[i + 1] for i in range(12))
    seen = []
    for _ in range(8):
        found = client.get("/api/discover/surprise", params={"avoid": "|".join(seen)}).json()
        assert found["id"] not in seen
        seen.append(found["id"])


def test_today_in_history_uses_the_sources_dates(client):
    found = client.get("/api/discover/today").json()
    assert {"sat:339999", "sat:111"} <= {c["id"] for c in found} and all("ago today" in c["anniversary"] for c in found)


def test_country_says_what_silence_means(client):
    se = client.get("/api/country/se").json()
    assert "incident:europe-supermarket-refrigeration-2026" in [i["id"] for i in se["incidents"]] and se["quakes"][0]["id"] == "quake:demo1" and se["cert"]
    fiji = client.get("/api/country/FJ").json()
    assert not fiji["incidents"] and "not that Fiji is safe" in fiji["coverage"]
    assert client.get("/api/country/XX").status_code == 404


def test_time_machine_only_knows_what_was_known(client):
    find = lambda day: next((i for i in client.get("/api/timemachine", params={"date": day}).json()["incidents"] if "coop-sweden" in i["id"]), None)
    assert find("2021-07-01") is None
    early = find("2021-07-02")
    assert early["then"] and all(k["date"] <= "2021-07-02" for k in early["then"]) and early["later"] > 0


def test_collections_never_export_private_things(client):
    add(client)
    secret = client.db.one("SELECT id FROM entity WHERE kind='item'")["id"]
    c = client.post("/api/collections", json={"title": "Mix"}).json()["id"]
    for e in (secret, "sat:25544"):
        assert client.put(f"/api/collections/{c}/items", json={"entity": e, "note": "n"}).status_code == 200
    assert len(client.get(f"/api/collections/{c}").json()["items"]) == 2
    out = client.get(f"/api/collections/{c}/export")
    assert "DEMO secret" not in out.text and out.json()["left_out"] == 1 and out.json()["items"][0]["attribution"]
    assert client.delete(f"/api/collections/{c}").status_code == 200 and client.get(f"/api/collections/{c}").status_code == 404
    assert client.get("/api/collections/exact-time/export").json()["items"]


def test_own_source_from_preview_to_removal(client):
    preview = client.post("/api/sources/test", json={"config": {"name": "M", "type": "csv"}, "content": "what,lat,lon\nA,1,2\n"}).json()
    assert not preview["ok"] and "what" in preview["fields"]
    preview = client.post("/api/sources/test", json={"config": {"name": "M", "type": "csv", "mapping": {"title": "what"}}, "content": "what,lat,lon\nA,1,2\n"}).json()
    assert preview["ok"] and preview["count"] == preview["located"] == 1
    assert client.db.one("SELECT COUNT(*) AS n FROM entity WHERE kind='item'")["n"] == 0  # a preview stores nothing
    id = add(client, views=["world"])
    assert client.get("/api/layer/item").json()[0]["title"] == "DEMO secret"
    assert client.get("/api/feed", params={"kinds": "item"}).json()["items"] == []
    assert id in [s["id"] for s in client.get("/api/sources").json()]
    assert client.delete(f"/api/sources/{id}").status_code == 200
    assert client.get("/api/layer/item").json() == [] and client.get("/api/search", params={"q": "secret"}).json() == []
    assert client.delete("/api/sources/usgs").status_code == 409


def test_a_source_on_the_inside_is_refused(client):
    r = client.post("/api/sources/test", json={"config": {"name": "x", "type": "rss", "url": "http://127.0.0.1:1/"}})
    assert r.status_code == 422 and "private network" in r.text


def test_keys_are_kept_apart(client):
    config = CustomConfig(name="K", type="json", url="https://example.org/x")
    id = client.ingest.add(config, b"[]", "Authorization", "Bearer very-secret")
    file = client.db.path.parent / "secrets.json"
    assert stat.S_IMODE(file.stat().st_mode) == 0o600 and stat.S_IMODE(client.db.path.stat().st_mode) == 0o600
    answer = client.get("/api/sources").text
    assert "very-secret" not in answer and '"has_key":true' in answer
    assert b"very-secret" not in client.db.path.read_bytes()
    client.delete(f"/api/sources/{id}")
    assert "very-secret" not in file.read_text()


def test_one_broken_source_leaves_the_rest_alone(db, monkeypatch):
    ingest = Ingest(db)
    answers = {}

    async def fetch(http, url, **_):
        answer = answers[url]
        if isinstance(answer, Exception):
            raise answer
        return net.Response(answer, {})
    monkeypatch.setattr(net, "fetch", fetch)
    usgs, kev = ingest.connectors["usgs"].urls["week"], ingest.connectors["kev"].urls["kev"]
    quake = json.dumps({"features": [{"id": "a", "properties": {"mag": 5, "time": 1798636849701, "place": "DEMO", "status": "automatic"}, "geometry": {"coordinates": [1, 2, 3]}}]}).encode()

    async def go(*ids):
        for id in ids:
            await ingest.start(id)
    answers |= {usgs: quake, kev: b'{"unexpected": true}'}
    asyncio.run(go("usgs", "kev"))
    states = {s["id"]: s for s in ingest.states()}
    assert states["usgs"]["health"] == "ok" and states["kev"]["health"] == "failing" and "unexpected shape" in states["kev"]["error"]
    # When it stops answering, what it said before stays, marked as old.
    answers[usgs] = net.FetchError("The source answered 503", 7200)
    asyncio.run(go("usgs"))
    s = {s["id"]: s for s in ingest.states()}["usgs"]
    import time
    assert s["health"] == "stale" and s["records"] == 1 and s["next_due"] > time.time() + 7000
    assert db.one("SELECT COUNT(*) AS n FROM entity WHERE kind='quake'")["n"] == 1


def test_repeats_are_stored_once_and_changes_are_kept(stocked):
    from krpmk.connectors import BUILTIN
    feed = lambda title: f"<rss><channel><item><title>{title}</title><link>https://example.org/1</link></item></channel></rss>".encode()
    count = lambda: stocked.one("SELECT COUNT(*) AS n FROM entity WHERE kind='advisory'")["n"]
    assert count() == 1
    for title in ("New wording", "New wording"):
        stocked.store(BUILTIN["cert-se"].parse({"feed": feed(title)}), source="cert-se")
    assert count() == 1 and stocked.one("SELECT COUNT(*) AS n FROM revision")["n"] == 1
    assert len(stocked.all("SELECT * FROM search WHERE search MATCH 'wording'")) == 1


def test_public_services_are_not_hammered(client):
    client.ingest._finish("celestrak", 4, {})
    r = client.post("/api/sources/celestrak/sync")
    assert r.status_code == 429 and "asked again" in r.text
    client.patch("/api/sources/celestrak", json={"interval": 300})
    assert next(s for s in client.get("/api/sources").json() if s["id"] == "celestrak")["interval"] >= 7200


@pytest.mark.parametrize("path", ["bands", "signals", "spectrum", "stations", "cyber/overview", "collections", "discover/tour", "layer/quake", "layer/incident", "geo/countries", "satellites/elements", "theme", "openapi.json"])
def test_the_rest_answers(client, path):
    assert client.get(f"/api/{path}").status_code == 200


def test_every_zap_channel_can_be_shown_and_says_whose_it_is(client):
    channels = client.get("/api/zap").json()
    assert len(channels) >= 40 and len({c["id"] for c in channels}) == len(channels)
    signals = {s["id"] for s in client.get("/api/signals").json()}
    policy = client.get("/api/status").headers["content-security-policy"]
    for c in channels:
        assert c["credit"] and c["page"].startswith("https://") and c["text"] and c["themes"], c["id"]
        assert c.get("signal") is None or c["signal"] in signals, c["id"]
        assert {"sound": c.get("src"), "picture": c.get("src"), "video": c.get("youtube") or c.get("channel"), "satellite": c.get("norad"), "live": c.get("hz"), "page": True}[c["kind"]], c["id"]
        if c["kind"] == "picture":
            assert "https://" + c["src"].split("/")[2] in policy, c["id"]


def test_satellite_recordings(client, monkeypatch):
    row = {"id": 7, "norad_cat_id": 25544, "start": "2026-12-30T08:02:05Z", "station_name": "DEMO", "transmitter_mode": "FM", "transmitter_description": "DEMO voice", "observation_frequency": 145800000, "payload": "https://example.org/a.ogg", "archive_url": None}
    asked = []

    async def fetch(http, url, **_):
        asked.append(url)
        return net.Response(json.dumps([row, row | {"id": 8, "payload": "javascript:alert(1)"}, row | {"id": 9, "norad_cat_id": 5}, row | {"id": 10, "payload": None}]).encode(), {})
    monkeypatch.setattr(net, "fetch", fetch)
    for _ in range(2):
        assert [r["id"] for r in client.get("/api/satellites/25544/recordings").json()] == [7]
    assert len(asked) == 1  # kept, not asked for again

    async def broken(http, url, **_):
        raise net.FetchError("The source answered 503")
    monkeypatch.setattr(net, "fetch", broken)
    assert client.get("/api/satellites/40000/recordings").status_code == 502
