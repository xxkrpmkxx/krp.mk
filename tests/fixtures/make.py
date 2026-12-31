"""Writes the small invented data the tests run on. Everything in it is made up and says DEMO."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

here = Path(__file__).parent
now = datetime.now(UTC)
stamp = lambda **ago: (now - timedelta(**ago)).strftime("%Y-%m-%dT%H:%M:%S")
gp = lambda number, name, motion, e=0.001, i=51.6, designator="1998-067A": {
    "OBJECT_NAME": name, "OBJECT_ID": designator, "EPOCH": stamp(hours=5) + ".000000", "MEAN_MOTION": motion, "ECCENTRICITY": e, "INCLINATION": i,
    "RA_OF_ASC_NODE": 100.0, "ARG_OF_PERICENTER": 80.0, "MEAN_ANOMALY": 20.0, "EPHEMERIS_TYPE": 0, "CLASSIFICATION_TYPE": "U", "NORAD_CAT_ID": number,
    "ELEMENT_SET_NO": 999, "REV_AT_EPOCH": 1, "BSTAR": 0.0001, "MEAN_MOTION_DOT": 0.0001, "MEAN_MOTION_DDOT": 0}
write = lambda name, value: (here / name).write_text(json.dumps(value, indent=1))
write("celestrak.json", [gp(25544, "DEMO STATION", 15.5), gp(339999, "DEMO BIG NUMBER", 14.1, i=98.0, designator="2026-001B"), gp(100002, "DEMO CLOCK", 2.0057, e=0.01, i=55, designator="2026-001A"), gp(40000, "DEMO STILL", 1.00271, e=0.0002, i=0.1, designator="2014-010A")])
satellite = {"norad_follow_id": None, "names": "", "deployed": None, "website": "", "operator": "None", "countries": "SE", "status": "in orbit", "decayed": None, "launched": f"1990-{now:%m-%d}T00:00:00Z"}
write("satnogs-satellites.json", [satellite | {"sat_id": "DEMO-1", "norad_cat_id": 339999, "name": "DEMO BIG NUMBER", "operator": "Demo Club", "website": "javascript:alert(1)"}, satellite | {"sat_id": "DEMO-2", "norad_cat_id": 111, "name": "DEMO GONE", "status": "re-entered", "decayed": "2001-02-03T00:00:00Z"}])
tx = {"description": "DEMO beacon", "downlink_high": None, "mode": "CW", "baud": None, "service": "Amateur", "updated": "2026-01-01T00:00:00Z", "citation": "", "unconfirmed": False}
write("satnogs-transmitters.json", [tx | {"norad_cat_id": 339999, "downlink_low": 145_800_000, "status": "active"}, tx | {"norad_cat_id": 339999, "downlink_low": 435_000_000, "status": "inactive"}, tx | {"norad_cat_id": 339999, "downlink_low": None, "status": "active"}])
quake = lambda id, mag, lat, lon, hours: {"type": "Feature", "id": id, "properties": {"mag": mag, "place": "DEMO place", "time": int((now - timedelta(hours=hours)).timestamp() * 1000), "url": "https://example.org/quake", "tsunami": 0, "status": "reviewed", "type": "earthquake", "net": "demo", "felt": None, "alert": None}, "geometry": {"type": "Point", "coordinates": [lon, lat, 10.0]}}
write("usgs.json", {"type": "FeatureCollection", "features": [quake("demo1", 6.2, 62.0, 15.0, 3), quake("demo2", 2.6, 0.5, -30.0, 90)]})
write("kev.json", {"vulnerabilities": [{"cveID": c, "vendorProject": "DemoCorp", "product": "DemoWare", "vulnerabilityName": "DEMO flaw", "dateAdded": stamp(days=d)[:10], "shortDescription": "DEMO: an invented flaw.", "requiredAction": "Update.", "dueDate": "2027-01-01", "knownRansomwareCampaignUse": r, "notes": "https://example.org/a ; https://example.org/b"} for c, d, r in (("CVE-2010-0001", 2, "Known"), ("CVE-2026-100001", 1, "Unknown"))]})
station = {"url": "https://example.org/stream", "homepage": "https://example.org", "country": "Sweden", "countrycode": "SE", "state": "", "language": "swedish", "tags": "demo,jazz", "codec": "MP3", "bitrate": 128, "hls": 0, "votes": 5, "lastcheckoktime_iso8601": "2026-12-01T00:00:00Z", "geo_lat": 59.3, "geo_long": 18.1}
write("stations.json", [station | {"stationuuid": "demo-1", "name": "DEMO Radio"}, station | {"stationuuid": "demo-2", "name": "DEMO Nowhere", "geo_lat": 0, "geo_long": 0}, station | {"stationuuid": "demo-3", "name": "DEMO Bad link", "url": "javascript:alert(1)"}])
(here / "feed.xml").write_text(f"""<?xml version="1.0"?><rss version="2.0"><channel><title>DEMO feed</title>
<item><title>DEMO warning about DemoCorp CVE-2010-0001</title><link>https://example.org/1</link><description>&lt;p&gt;DEMO &lt;b&gt;text&lt;/b&gt;&lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;</description><pubDate>{now - timedelta(hours=2):%a, %d %b %Y %H:%M:%S} +0000</pubDate></item></channel></rss>""")
