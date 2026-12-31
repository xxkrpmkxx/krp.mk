"""A database with the invented data, for the browser test."""

import runpy
from pathlib import Path

from krpmk.config import data_dir
from krpmk.connectors import BUILTIN
from krpmk.db import Database
from krpmk.ingest import Ingest

fixtures = Path(__file__).parent.parent / "fixtures"
runpy.run_path(str(fixtures / "make.py"))
db = Database(data_dir() / "krpmk.db")
ingest = Ingest(db)
for id, key, file in (("celestrak", "active", "celestrak.json"), ("satnogs-satellites", "satellites", "satnogs-satellites.json"), ("satnogs-transmitters", "transmitters", "satnogs-transmitters.json")):
    db.set_raw(id, key, (fixtures / file).read_bytes())
for id, key, file in (("usgs", "week", "usgs.json"), ("kev", "kev", "kev.json"), ("radio-browser", "stations", "stations.json"), ("cert-se", "feed", "feed.xml")):
    ingest._finish(id, db.store(BUILTIN[id].parse({key: (fixtures / file).read_bytes()}), source=id), {})
ingest.load_archive()
ingest.rebuild_satellites()
# One source that has failed, which must not stop anything else from working.
ingest._fail("gdelt", "The source answered 503", None)

# A watched town with invented reports. Nothing is asked for in this run, so they stay as they are.
with db.write() as c:
    c.execute("INSERT INTO place (id,name,region,country,lat,lon,timezone,created,seen) VALUES ('demoville-1','Demoville','Nowhere','SE',59,18,'Europe/Stockholm','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')")
    for n, (source, kind, trust, title, crime) in enumerate((("police-se", "police", "official", "DEMO police report", 1), ("flashback", "forum", "talk", "DEMO thread about a robbery", 1), ("bluesky", "post", "talk", "DEMO holiday picture <img src=x onerror=alert(1)><b><b>", 0))):
        c.execute("INSERT INTO place_item (place,source,id,kind,trust,title,text,url,by_whom,at,first_seen,crime) VALUES ('demoville-1',?,?,?,?,?,'','https://example.org/','DEMO',?,?,?)", (source, str(n), kind, trust, title, f"2026-01-02T0{n}:00:00Z", "2026-01-02T00:00:00Z", crime))
    c.execute("""INSERT INTO place_state (place,source,read,due,cameras) VALUES ('demoville-1','trafikverket','2026-01-02T00:00:00Z',0,'[{"id":"trafikverket-0","name":"DEMO camera","image":"https://example.org/a.jpg","km":1.0}]')""")
