"""Parsers: dates, feeds, orbits and the person's own files."""

import json

import pytest

from krpmk.connectors import BUILTIN
from krpmk.connectors.custom import CustomConfig, CustomConnector
from krpmk.connectors.space import build_satellites, orbit
from krpmk.feeds import parse_feed, plain
from krpmk.geo import country_at
from krpmk.models import parse_time


@pytest.mark.parametrize("given, expected", [
    ("Mon, 21 Dec 2026 16:48:57 CET", "2026-12-21T15:48:57Z"), ("Tue, 14 Jul 2026 10:00:00 CEST", "2026-07-14T08:00:00Z"), ("Tue, 22 Dec 2026 14:05:00 +0100", "2026-12-22T13:05:00Z"),
    ("2026-12-30T04:20:58.621920", "2026-12-30T04:20:58Z"), ("20261016T160000Z", "2026-10-16T16:00:00Z"), ("2026-02-03", "2026-02-03"), (1798636849701, "2026-12-30T13:20:49Z"), (0, "1970-01-01T00:00:00Z"),
    ("yesterday", None), ("", None), (None, None), ("2026-13-40", None),
])
def test_dates_become_utc_and_unknown_stays_unknown(given, expected):
    assert parse_time(given) == expected


def test_html_becomes_text():
    assert plain("<p>One &amp; two</p><script>alert(1)</script><p>Three</p>") == "One & two\n\nThree"


def test_atom_and_rss():
    atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><title>A</title><link rel="self" href="https://x.example/self"/><link href="https://x.example/a"/><id>1</id><updated>2026-01-02T03:04:05Z</updated></entry></feed>'
    title, entries = parse_feed(atom)
    assert title == "T" and entries[0]["url"] == "https://x.example/a"
    bad = b"<rss><channel><item><title>X</title><link>javascript:alert(1)</link></item></channel></rss>"
    assert parse_feed(bad)[1][0]["url"] is None


@pytest.mark.parametrize("body", [
    b'<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss><channel><item><title>&x;</title></item></channel></rss>',
    b'<!DOCTYPE r [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><rss><channel><title>&b;</title></channel></rss>', b"<html><body>no</body></html>", b"not xml",
])
def test_hostile_or_wrong_xml_is_refused(body):
    with pytest.raises(ValueError):
        parse_feed(body)


def test_orbits():
    base = {"ECCENTRICITY": 0.001, "INCLINATION": 51.6}
    assert orbit(base | {"MEAN_MOTION": 15.5})["orbit"] == "LEO"
    assert orbit(base | {"MEAN_MOTION": 2.0057})["orbit"] == "MEO"
    still = orbit(base | {"MEAN_MOTION": 1.00273791, "ECCENTRICITY": 0})
    # The well-known height of the geostationary ring, a turn in one sidereal day.
    assert still["orbit"] == "GEO" and still["perigee_km"] == pytest.approx(35786, abs=2) and still["period_min"] == 1436.1
    assert orbit({"ECCENTRICITY": 0.7, "INCLINATION": 63, "MEAN_MOTION": 2.0})["orbit"] == "HEO"


def test_satellites_are_combined_and_large_numbers_survive(stocked):
    records, elements = build_satellites({s: stocked.raw(s) for s in ("celestrak", "satnogs-satellites", "satnogs-transmitters")})
    big = next(r for r in records if r.id == "sat:339999")
    assert big.data["norad"] == 339999 and big.data["operator"] == "Demo Club" and big.country == "SE"
    assert [t["status"] for t in big.data["transmitters"]] == ["active", "inactive"]  # the one with no frequency is left out
    assert big.data["website"] is None  # javascript: is not a website
    gone = next(r for r in records if r.id == "sat:111")
    assert gone.status == "historical" and not gone.data["has_elements"] and "re-entered" in gone.summary
    assert [e[0] for e in elements] == [25544, 40000, 100002, 339999]


def test_stations_without_a_place_or_a_safe_stream_are_left_out(stocked):
    assert [r["id"] for r in stocked.all("SELECT id FROM entity WHERE kind='station'")] == ["station:demo-1"]


def test_country_from_point():
    assert country_at(62, 15) == "SE" and country_at(48.8, 2.3) == "FR" and country_at(0.5, -30) is None and country_at(None, 3) is None


def custom(type, body, **config):
    c = CustomConnector("user-x", CustomConfig(name="Mine", type=type, **config))
    return c.parse({"body": body.encode()})


def test_own_json_csv_and_geojson():
    r = custom("json", json.dumps({"meta": 1, "rows": [{"Name": "A", "Lat": 59.3, "Lng": 18, "date": "2026-01-02", "link": "https://x.example"}]}))[0]
    assert (r.title, r.lat, r.lon, r.country, r.published, r.classification) == ("A", 59.3, 18.0, "SE", "2026-01-02", "private")
    r = custom("json", '{"a":{"b":[{"x":{"t":"Deep"}}]}}', items_path="a.b", mapping={"title": "x.t"})[0]
    assert r.title == "Deep"
    rows = custom("csv", "name;latitude;longitude\nUp;95;10\nHere;59.3;18.1\n")
    assert [r.lat for r in rows] == [None, 59.3]  # an impossible place is no place
    r = custom("geojson", json.dumps({"type": "FeatureCollection", "features": [{"properties": {"title": "P"}, "geometry": {"type": "Point", "coordinates": [18, 59]}}]}))[0]
    assert (r.lat, r.lon) == (59, 18)


@pytest.mark.parametrize("type, body, says", [("json", "{", "not valid JSON"), ("json", '{"a":[{"x":1}],"b":[{"y":1}]}', "Say where the list is"), ("json", '[{"x":1}]', "Map a field"), ("geojson", "[]", "GeoJSON"), ("rss", "hello", "not a feed"), ("json", "[" * 100_000, "not valid JSON")])
def test_a_wrong_source_says_what_is_wrong(type, body, says):
    with pytest.raises(ValueError, match=says):
        custom(type, body)


def test_every_source_says_what_it_is():
    for c in BUILTIN.values():
        d = c.describe()
        assert all(d[k] for k in ("name", "description", "coverage", "license", "attribution", "area")), c.id
        # EiBi has no encrypted address; what it says is only ever shown as text.
        assert d["urls"] == [] or d["terms_url"].startswith("https://") or c.id == "eibi", c.id
        assert not d["urls"] or c.interval >= 600, c.id


def test_the_archive_is_sourced():
    records = BUILTIN["archive"].parse(BUILTIN["archive"].load())
    kinds = {k: [r for r in records if r.kind == k] for k in ("incident", "signal", "band")}
    assert len(kinds["incident"]) >= 15 and len(kinds["signal"]) >= 15 and len(kinds["band"]) >= 30
    assert len({r.id for r in records}) == len(records)
    for i in kinds["incident"]:
        assert i.data["sources"] and all(s["url"].startswith("https://") for s in i.data["sources"]), i.id
        dates = [k["date"] for k in i.data["known_at"]]
        assert dates == sorted(dates) and all(k["source_url"] for k in i.data["known_at"]), i.id
        assert i.event_time or i.data["date_note"], i.id
        if i.data["attribution"]:
            assert i.data["attribution"]["by"] and i.data["attribution"]["source_url"], i.id
    for s in kinds["signal"]:
        assert s.data["sources"], s.id
    for b in kinds["band"]:
        assert b.data["low_hz"] < b.data["high_hz"] and b.data["source"]["url"], b.id
