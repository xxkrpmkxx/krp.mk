import json
import runpy
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from krpmk.app import create_app
from krpmk.connectors import BUILTIN
from krpmk.db import Database

FIXTURES = Path(__file__).parent.parent / "fixtures"
# Written anew each time, since much of what is tested is about how old things are.
runpy.run_path(str(FIXTURES / "make.py"))


@pytest.fixture
def db(tmp_path):
    return Database(tmp_path / "test.db")


@pytest.fixture
def stocked(db):
    """The archive and a little of each source, marked DEMO where a person would read it."""
    for key in ("celestrak", "satnogs-satellites", "satnogs-transmitters"):
        name = {"celestrak": "active", "satnogs-satellites": "satellites", "satnogs-transmitters": "transmitters"}[key]
        db.set_raw(key, name, (FIXTURES / f"{key}.json").read_bytes())
    for id, key, file in (("usgs", "week", "usgs.json"), ("kev", "kev", "kev.json"), ("radio-browser", "stations", "stations.json"), ("cert-se", "feed", "feed.xml")):
        db.store(BUILTIN[id].parse({key: (FIXTURES / file).read_bytes()}), source=id)
    return db


@pytest.fixture
def client(stocked):
    app = create_app(stocked, sync=False)
    app.state.ingest.rebuild_satellites()
    with TestClient(app, headers={"X-KRPMK": "1"}) as c:
        c.ingest = app.state.ingest
        c.db = stocked
        yield c


def fixture(name):
    return json.loads((FIXTURES / name).read_text())
