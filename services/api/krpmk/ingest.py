"""Keeps the sources up to date: when to ask, how to store, what to do when one fails."""

import asyncio
import hashlib
import json
import logging
import time

from . import net
from .config import data_dir
from .connectors import BUILTIN
from .connectors.base import Connector
from .connectors.custom import CustomConfig, CustomConnector
from .connectors.space import build_satellites
from .db import Database
from .models import now
from .secrets import Secrets

log = logging.getLogger("krpmk.ingest")
RAW_SPACE = ("celestrak", "celestrak-groups", "celestrak-debris", "satnogs-satellites", "satnogs-transmitters")


class Ingest:
    def __init__(self, db: Database):
        self.db = db
        self.secrets = Secrets(db.path.parent if db.path else data_dir())
        self.connectors: dict[str, Connector] = dict(BUILTIN)
        self.listeners: set[asyncio.Queue] = set()
        self.syncing: set[str] = set()
        self._elements: tuple[str, bytes] | None = None
        self._slots = asyncio.Semaphore(4)
        self._tasks: set[asyncio.Task] = set()
        self._wake = asyncio.Event()
        for row in db.all("SELECT id, config FROM source WHERE config IS NOT NULL"):
            self.connectors[row["id"]] = CustomConnector(row["id"], CustomConfig(**json.loads(row["config"])))
        with db.write() as c:
            for id, connector in self.connectors.items():
                c.execute("INSERT OR IGNORE INTO source (id, enabled) VALUES (?,?)", (id, int(connector.enabled)))

    # What the interface sees

    def states(self) -> list[dict]:
        rows = {r["id"]: r for r in self.db.all("SELECT * FROM source")}
        out = []
        for id, connector in self.connectors.items():
            r = rows[id]
            interval = r["interval"] or connector.interval
            if not r["enabled"]:
                health = "off"
            elif id in self.syncing:
                health = "syncing"
            elif r["failures"]:
                health = "failing" if not r["last_success"] else "stale"
            else:
                health = "ok" if r["last_success"] else "waiting"
            out.append(connector.describe() | {
                "enabled": bool(r["enabled"]), "interval": interval, "last_attempt": r["last_attempt"], "last_success": r["last_success"],
                "failures": r["failures"], "error": r["error"], "records": r["records"], "health": health,
                "next_due": r["next_due"] if r["enabled"] and interval else None, "has_key": bool(self.secrets.headers(id)),
            })
        return out

    def announce(self, event: dict):
        for queue in list(self.listeners):
            if queue.qsize() < 200:
                queue.put_nowait(event)

    # Scheduling

    async def run(self):
        await asyncio.to_thread(self.load_archive)
        await asyncio.to_thread(self.rebuild_satellites)
        while True:
            for row in self.db.all("SELECT id FROM source WHERE enabled=1 AND next_due <= ?", (time.time(),)):
                connector = self.connectors.get(row["id"])
                if connector and connector.urls and row["id"] not in self.syncing:
                    self.start(row["id"])
            row = self.db.one("SELECT MIN(next_due) AS due FROM source WHERE enabled=1")
            self._wake.clear()
            # Sleep until something is due, rather than looking every second.
            wait = max(1, min((row["due"] or 0) - time.time(), 300)) if row else 300
            if self.syncing:
                wait = max(wait, 5)
            try:
                await asyncio.wait_for(self._wake.wait(), wait)
            except TimeoutError:
                pass

    def start(self, id: str) -> asyncio.Task:
        self.syncing.add(id)
        task = asyncio.create_task(self._sync(id))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def stop(self):
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

    def load_archive(self):
        archive = self.connectors["archive"]
        bodies = archive.load()
        digest = hashlib.sha256(b"".join(bodies.values())).hexdigest()
        if self._validators("archive").get("digest") != digest:
            count = self.db.store(archive.parse(bodies), source="archive", replace=True)
            self._finish("archive", count, {"digest": digest})

    def _validators(self, id: str) -> dict:
        row = self.db.one("SELECT validators FROM source WHERE id=?", (id,))
        return json.loads(row["validators"]) if row else {}

    # One source

    async def _sync(self, id: str):
        connector = self.connectors[id]
        self.announce({"type": "sync", "source": id, "state": "started"})
        try:
            async with self._slots:
                with self.db.write() as c:
                    c.execute("UPDATE source SET last_attempt=? WHERE id=?", (now(), id))
                validators = self._validators(id)
                # A source in several parts is stored whole or not at all, so a part that says
                # "unchanged" would leave a hole in one that replaces its records.
                if connector.replace and len(connector.urls) > 1:
                    validators = {}
                bodies, fresh = {}, {}
                private = isinstance(connector, CustomConnector) and connector.config.own_network
                async with net.client(private) as http:
                    for key, url in connector.urls.items():
                        try:
                            r = await net.fetch(http, url, validators=validators.get(key), max_bytes=connector.max_bytes,
                                                headers=self.secrets.headers(id))
                        except net.NotUpdated:
                            r = None
                            if connector.raw and key not in self.db.raw(id):
                                raise net.FetchError("The source has nothing newer than this address already fetched. It will be asked again in two hours.", 7200) from None
                        fresh[key] = validators.get(key)
                        if r:
                            bodies[key], fresh[key] = r.body, r.validators
                        if len(connector.urls) > 1:
                            await asyncio.sleep(1)
                count = await asyncio.to_thread(self._store, connector, bodies)
            if id not in self.connectors:
                return
            self._finish(id, count, fresh)
            self.announce({"type": "sync", "source": id, "state": "done", "records": count})
        except Exception as error:
            # One broken source must not take the others with it.
            if not isinstance(error, (net.FetchError, ValueError, KeyError)):
                log.exception("Source %s failed", id)
            message = str(error) if isinstance(error, (net.FetchError, ValueError)) else f"The answer has an unexpected shape ({type(error).__name__}: {error})"
            self._fail(id, message[:500], getattr(error, "retry_after", None))
            self.announce({"type": "sync", "source": id, "state": "failed", "error": message[:500]})
        finally:
            self.syncing.discard(id)
            self._wake.set()

    def _store(self, connector: Connector, bodies: dict[str, bytes]) -> int | None:
        """How many records there are now, or None when nothing had changed."""
        if not bodies:
            return None
        records = connector.parse(bodies)
        if connector.raw:
            for key, body in bodies.items():
                self.db.set_raw(connector.id, key, body)
            if connector.id in RAW_SPACE:
                self.rebuild_satellites()
            return connector.tally(self.db.raw(connector.id))
        self.db.store(records, source=connector.id, replace=connector.replace)
        if oldest := connector.oldest():
            self.db.prune(connector.id, oldest)
        return self.db.one("SELECT COUNT(*) AS n FROM entity WHERE source=?", (connector.id,))["n"]

    def _finish(self, id: str, count: int | None, validators: dict):
        interval = self._interval(id)
        with self.db.write() as c:
            c.execute(
                "UPDATE source SET last_success=?, next_due=?, failures=0, error=NULL, records=COALESCE(?,records), validators=? WHERE id=?",
                (now(), time.time() + interval if interval else 1e12, count, json.dumps(validators), id),
            )
            c.execute("INSERT INTO sync_log VALUES (?,?,1,?)", (id, now(), "No change" if count is None else f"{count} records"))
            c.execute("DELETE FROM sync_log WHERE at < datetime('now','-14 days')")

    def _fail(self, id: str, message: str, retry_after: float | None):
        with self.db.write() as c:
            row = c.execute("SELECT failures FROM source WHERE id=?", (id,)).fetchone()
            if not row:
                return
            # A minute, then two, four … but never sooner than the source asked for.
            wait = max(min(60 * 2 ** row["failures"], 6 * 3600), retry_after or 0)
            c.execute("UPDATE source SET failures=failures+1, error=?, next_due=? WHERE id=?", (message, time.time() + wait, id))
            c.execute("INSERT INTO sync_log VALUES (?,?,0,?)", (id, now(), message))

    def _interval(self, id: str) -> int:
        row = self.db.one("SELECT interval FROM source WHERE id=?", (id,))
        return (row["interval"] if row else None) or self.connectors[id].interval

    # Satellites are put together from several sources

    def rebuild_satellites(self):
        on = {r["id"] for r in self.db.all("SELECT id FROM source WHERE enabled=1")}
        records, elements = build_satellites({s: self.db.raw(s) for s in RAW_SPACE if s in on})
        self.db.store(records, source="satellites", replace=True)
        body = json.dumps(elements, separators=(",", ":")).encode()
        self._elements = (hashlib.sha256(body).hexdigest()[:16], body)

    def elements(self) -> tuple[str, bytes]:
        if self._elements is None:
            self.rebuild_satellites()
        return self._elements

    # The person's own sources

    def add(self, config: CustomConfig, body: bytes | None, header: str | None, key: str | None) -> str:
        id = "user-" + hashlib.sha256(f"{config.name}{time.time_ns()}".encode()).hexdigest()[:10]
        connector = CustomConnector(id, config)
        records = connector.parse({"body": body}) if body is not None else None
        self.connectors[id] = connector
        with self.db.write() as c:
            c.execute("INSERT INTO source (id, enabled, config) VALUES (?,1,?)", (id, config.model_dump_json()))
        if header and key:
            self.secrets.set(id, header, key)
        if records is not None:
            self._finish(id, self.db.store(records, source=id, replace=True), {})
        self._wake.set()
        return id

    def update(self, id: str, enabled: bool | None, interval: int | None):
        with self.db.write() as c:
            if enabled is not None:
                c.execute("UPDATE source SET enabled=?, failures=0, error=NULL WHERE id=?", (int(enabled), id))
            if interval is not None:
                # Asking a public service more often than its connector says is not on offer.
                least = 300 if id.startswith("user-") else self.connectors[id].interval
                c.execute("UPDATE source SET interval=?, next_due=MIN(next_due, ?) WHERE id=?", (max(least, interval), time.time() + max(least, interval), id))
        if enabled is not None and id in RAW_SPACE:
            self.rebuild_satellites()
        self._wake.set()

    def remove(self, id: str):
        self.connectors.pop(id, None)
        self.secrets.set(id, None, None)
        self.db.forget_source(id)
