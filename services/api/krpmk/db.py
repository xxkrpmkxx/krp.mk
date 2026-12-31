"""SQLite storage: one file, safe to use from the server's worker threads."""

import json
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

from .models import Record, now

SCHEMA = """
CREATE TABLE IF NOT EXISTS entity (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, source TEXT NOT NULL, title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '', url TEXT, lat REAL, lon REAL, precision TEXT, country TEXT,
  event_time TEXT, published TEXT, fetched TEXT NOT NULL, updated TEXT NOT NULL,
  status TEXT NOT NULL, confidence TEXT, classification TEXT NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS entity_kind ON entity(kind, COALESCE(event_time, published) DESC);
CREATE INDEX IF NOT EXISTS entity_source ON entity(source);
CREATE INDEX IF NOT EXISTS entity_country ON entity(country, kind);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED, title, summary, extra, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS revision (
  entity TEXT NOT NULL, at TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS revision_entity ON revision(entity);
CREATE TABLE IF NOT EXISTS raw (source TEXT NOT NULL, key TEXT NOT NULL, body BLOB NOT NULL, PRIMARY KEY (source, key));
CREATE TABLE IF NOT EXISTS source (
  id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, interval INTEGER, config TEXT,
  last_attempt TEXT, last_success TEXT, next_due REAL NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
  error TEXT, records INTEGER NOT NULL DEFAULT 0, validators TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS sync_log (source TEXT NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL, message TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS place (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, also TEXT, region TEXT, country TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, timezone TEXT,
  created TEXT NOT NULL, seen TEXT NOT NULL, keep INTEGER NOT NULL DEFAULT 1, off TEXT NOT NULL DEFAULT '[]', alarm TEXT
);
CREATE TABLE IF NOT EXISTS place_item (
  place TEXT NOT NULL, source TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, trust TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL,
  url TEXT, by_whom TEXT, at TEXT NOT NULL, first_seen TEXT NOT NULL, crime INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (place, source, id)
);
CREATE INDEX IF NOT EXISTS place_item_at ON place_item(place, at DESC);
CREATE TABLE IF NOT EXISTS place_state (
  place TEXT NOT NULL, source TEXT NOT NULL, read TEXT, error TEXT, due REAL NOT NULL DEFAULT 0, cameras TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (place, source)
);
CREATE TABLE IF NOT EXISTS collection (id TEXT PRIMARY KEY, title TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS collection_item (
  collection TEXT NOT NULL REFERENCES collection(id) ON DELETE CASCADE, entity TEXT NOT NULL,
  title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', added TEXT NOT NULL, PRIMARY KEY (collection, entity)
);
"""

# Kinds whose wording matters over time, so a change to it is kept.
REVISED = {"advisory", "cve", "incident", "item"}


class Database:
    def __init__(self, path: Path):
        self.path = path
        self._local = threading.local()
        self._write = threading.RLock()
        with self.write() as c:
            c.executescript(SCHEMA)
            # Made before there were alarms.
            if "alarm" not in {r["name"] for r in c.execute("PRAGMA table_info(place)")}:
                c.execute("ALTER TABLE place ADD COLUMN alarm TEXT")
        path.chmod(0o600)

    @property
    def connection(self) -> sqlite3.Connection:
        c = getattr(self._local, "connection", None)
        if c is None:
            c = sqlite3.connect(self.path, timeout=30, check_same_thread=False)
            c.row_factory = sqlite3.Row
            c.execute("PRAGMA journal_mode=WAL")
            c.execute("PRAGMA synchronous=NORMAL")
            c.execute("PRAGMA foreign_keys=ON")
            self._local.connection = c
        return c

    @contextmanager
    def write(self):
        with self._write, self.connection as c:
            yield c

    def all(self, sql: str, args=()) -> list[sqlite3.Row]:
        return self.connection.execute(sql, args).fetchall()

    def one(self, sql: str, args=()) -> sqlite3.Row | None:
        return self.connection.execute(sql, args).fetchone()

    def store(self, records: list[Record], *, source: str, replace: bool = False) -> int:
        """Insert or update. With replace, what the source no longer lists goes away."""
        stamp = now()
        records = list({r.id: r for r in records}.values())
        with self.write() as c:
            old = {
                r["id"]: r
                for r in c.execute("SELECT id, title, summary, url, event_time, data FROM entity WHERE source=?", (source,))
            }
            for r in records:
                r.source = r.source or source
                body = json.dumps(r.data, ensure_ascii=False, separators=(",", ":"))
                before = old.get(r.id)
                if before and (before["title"], before["summary"], before["url"], before["event_time"], before["data"]) == (
                    r.title, r.summary, r.url, r.event_time, body,
                ):
                    continue
                if before and r.kind in REVISED and (before["title"], before["summary"]) != (r.title, r.summary):
                    c.execute("INSERT INTO revision VALUES (?,?,?,?)", (r.id, stamp, before["title"], before["summary"]))
                c.execute(
                    """INSERT INTO entity (id,kind,source,title,summary,url,lat,lon,precision,country,event_time,published,
                         fetched,updated,status,confidence,classification,data)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                       ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, source=excluded.source, title=excluded.title,
                         summary=excluded.summary, url=excluded.url, lat=excluded.lat, lon=excluded.lon,
                         precision=excluded.precision, country=excluded.country, event_time=excluded.event_time,
                         published=excluded.published, updated=excluded.updated, status=excluded.status,
                         confidence=excluded.confidence, classification=excluded.classification, data=excluded.data""",
                    (r.id, r.kind, source, r.title, r.summary, r.url, r.lat, r.lon, r.precision, r.country, r.event_time,
                     r.published, stamp, stamp, r.status, r.confidence, r.classification, body),
                )
                if before:
                    c.execute("DELETE FROM search WHERE rowid=(SELECT rowid FROM entity WHERE id=?)", (r.id,))
                c.execute(
                    "INSERT INTO search(rowid,id,title,summary,extra) SELECT rowid,?,?,?,? FROM entity WHERE id=?",
                    (r.id, r.title, r.summary[:2000], _extra(r), r.id),
                )
            if replace:
                self._remove(c, set(old) - {r.id for r in records})
        return len(records)

    def _remove(self, c, ids):
        for i in ids:
            c.execute("DELETE FROM search WHERE rowid=(SELECT rowid FROM entity WHERE id=?)", (i,))
            c.execute("DELETE FROM entity WHERE id=?", (i,))
            c.execute("DELETE FROM revision WHERE entity=?", (i,))

    def forget_source(self, source: str):
        with self.write() as c:
            self._remove(c, [r["id"] for r in c.execute("SELECT id FROM entity WHERE source=?", (source,)).fetchall()])
            c.execute("DELETE FROM raw WHERE source=?", (source,))
            c.execute("DELETE FROM sync_log WHERE source=?", (source,))
            c.execute("DELETE FROM source WHERE id=?", (source,))

    def prune(self, source: str, older_than: str):
        with self.write() as c:
            rows = c.execute(
                "SELECT id FROM entity WHERE source=? AND COALESCE(event_time,published) < ?", (source, older_than)
            ).fetchall()
            self._remove(c, [r["id"] for r in rows])

    def set_raw(self, source: str, key: str, body: bytes):
        with self.write() as c:
            c.execute("INSERT OR REPLACE INTO raw VALUES (?,?,?)", (source, key, body))

    def raw(self, source: str) -> dict[str, bytes]:
        return {r["key"]: r["body"] for r in self.all("SELECT key, body FROM raw WHERE source=?", (source,))}


def _extra(r: Record) -> str:
    """Words worth finding a record by that aren't in its title or summary."""
    words = [r.country or ""]
    for key in ("norad", "designator", "operator", "vendor", "product", "cves", "tags", "organisation", "sector", "names", "category"):
        value = r.data.get(key)
        if isinstance(value, list):
            words += [str(v) for v in value]
        elif value:
            words.append(str(value))
    return " ".join(words)


def entity(row: sqlite3.Row) -> dict:
    out = dict(row)
    out["data"] = json.loads(out["data"])
    return out
