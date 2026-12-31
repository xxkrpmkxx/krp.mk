"""The HTTP API and the built interface, for this computer by default."""

import asyncio
import json
import os
import time
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime
from functools import lru_cache
from urllib.parse import urlsplit

from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, Path, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field, ValidationError
from starlette.middleware.gzip import GZipMiddleware
from starlette.staticfiles import StaticFiles

from . import net
from .config import BUNDLED, VERSION, data_dir, web_dir
from .connectors.radio import on_air, rows as eibi_rows
from .connectors.custom import CustomConfig, CustomConnector
from .db import Database, entity
from .discovery import Discovery, card
from .feeds import web_link
from .geo import by_iso, centre
from .ingest import Ingest
from . import places as town, watch
from .live import LAYERS as MOVING, Live
from .net import FetchError
from .receiver import MODES, ReceiverError, Session
from .models import STATUSES, now
from .theme import omarchy_theme

MAX_IMPORT = 20_000_000
LAYERS = {"quake", "natural", "station", "signal", "incident", "item"}

CSP = "; ".join((
    # Cesium compiles WebAssembly and starts its workers from blobs.
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval' blob:", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://gibs.earthdata.nasa.gov https://sdo.gsfc.nasa.gov https://soho.nascom.nasa.gov https://cdn.star.nesdis.noaa.gov", "connect-src 'self' data: blob: https://gibs.earthdata.nasa.gov",
    # Broadcasters are everywhere, and only play when asked to.
    "media-src http: https: blob:", "frame-src http: https:", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
))


class PlaceAdd(BaseModel):
    id: str = Field(max_length=120)


class AlarmRules(BaseModel):
    serious: bool = True
    crime: bool = False
    words: list[Annotated[str, Field(min_length=3, max_length=40)]] = Field(default=[], max_length=12)


class PlaceChange(BaseModel):
    alarm: AlarmRules | None = None
    keep: bool | None = None
    off: list[str] | None = Field(default=None, max_length=40)
    seen: bool = False


class KeySet(BaseModel):
    value: str | None = Field(default=None, max_length=1000, pattern=r"^[\x21-\x7e]*$")


class SourceAdd(BaseModel):
    config: CustomConfig
    header: str | None = Field(default=None, max_length=100, pattern=r"^[A-Za-z0-9-]*$")
    key: str | None = Field(default=None, max_length=4000)
    content: str | None = Field(default=None, max_length=MAX_IMPORT)


class SourceChange(BaseModel):
    enabled: bool | None = None
    interval: int | None = Field(default=None, ge=300, le=30 * 86400)


class CollectionAdd(BaseModel):
    title: str = Field(min_length=1, max_length=120)


class ItemAdd(BaseModel):
    entity: str = Field(max_length=2100)
    note: str = Field(default="", max_length=5000)


def flat(group: BaseExceptionGroup) -> list[BaseException]:
    return [e for x in group.exceptions for e in (flat(x) if isinstance(x, BaseExceptionGroup) else [x])]


def create_app(db: Database | None = None, *, sync: bool = True, idle_exit: int = 0, on_idle=None) -> FastAPI:
    db = db or Database(data_dir() / "krpmk.db")
    ingest = Ingest(db)
    discovery = Discovery(db)
    places = town.Places(db, ingest.secrets, ingest.announce)
    live = Live(places)
    allowed_hosts = {"127.0.0.1", "localhost", "[::1]", "testserver"} | set(filter(None, os.environ.get("KRPMK_ALLOWED_HOSTS", "").split(",")))
    seen = {"at": time.monotonic()}
    scanning: set[WebSocket] = set()

    async def watch_idle():
        while True:
            await asyncio.sleep(min(60, max(1, idle_exit / 4)))
            if not ingest.listeners and not scanning and not places.keeping and time.monotonic() - seen["at"] > idle_exit:
                on_idle()
                return

    @asynccontextmanager
    async def lifespan(app):
        tasks = []
        if sync:
            tasks.append(asyncio.create_task(ingest.run()))
            tasks.append(asyncio.create_task(places.run()))
        else:
            await asyncio.to_thread(ingest.load_archive)
        if idle_exit and on_idle:
            tasks.append(asyncio.create_task(watch_idle()))
        yield
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await ingest.stop()

    app = FastAPI(title="KRP.MK Radio & Intelligence", version=VERSION, lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url="/api/openapi.json")
    app.state.db, app.state.ingest, app.state.discovery = db, ingest, discovery
    app.state.places = places
    app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=5)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        """Only this app's own pages may use the API, whatever else is open in the browser."""
        seen["at"] = time.monotonic()
        host = request.headers.get("host", "")
        name = host if host.endswith("]") else host.rsplit(":", 1)[0]
        if name not in allowed_hosts:
            return JSONResponse({"detail": "Unknown host"}, 421)
        origin = request.headers.get("origin")
        if (origin and urlsplit(origin).netloc != host) or request.headers.get("sec-fetch-site") == "cross-site" and request.url.path.startswith("/api"):
            return JSONResponse({"detail": "Not from another site"}, 403)
        if request.method not in ("GET", "HEAD") and request.headers.get("x-krpmk") != "1":
            return JSONResponse({"detail": "Missing X-KRPMK header"}, 403)
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = CSP
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.url.path.startswith("/api") and "cache-control" not in response.headers:
            response.headers["Cache-Control"] = "no-store"
        return response

    def find(id: str) -> dict:
        row = db.one("SELECT * FROM entity WHERE id=?", (id,))
        if not row:
            raise HTTPException(404, "There is nothing with that name here")
        return entity(row)

    # State

    @app.get("/api/status")
    def status():
        sources = ingest.states()
        on = [s for s in sources if s["enabled"]]
        counts = {r["kind"]: r["n"] for r in db.all("SELECT kind, COUNT(*) AS n FROM entity GROUP BY kind")}
        return {
            "app": "krpmk", "version": VERSION, "time": now(), "counts": counts, "statuses": STATUSES,
            "sources": {"active": len(on), "total": len(sources), "failing": [s["name"] for s in on if s["health"] in ("failing", "stale")],
                        "syncing": [s["name"] for s in on if s["health"] == "syncing"], "waiting": sum(s["health"] == "waiting" for s in on)},
            "last_sync": max((s["last_success"] for s in on if s["last_success"] and s["interval"]), default=None),
            "hardware": [],
        }

    @app.get("/api/theme")
    def theme():
        return {"omarchy": omarchy_theme()}

    @app.get("/api/events")
    async def events(request: Request):
        queue: asyncio.Queue = asyncio.Queue()
        ingest.listeners.add(queue)

        async def lines():
            try:
                yield "retry: 3000\n\n"
                while True:
                    try:
                        yield f"data: {json.dumps(await asyncio.wait_for(queue.get(), 20))}\n\n"
                    except TimeoutError:
                        yield ": still here\n\n"
            finally:
                ingest.listeners.discard(queue)
                seen["at"] = time.monotonic()

        return StreamingResponse(lines(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "Content-Encoding": "identity"})

    # Things

    @app.get("/api/satellites/elements")
    def elements(request: Request):
        tag, body = ingest.elements()
        etag = f'"{tag}"'
        headers = {"ETag": etag, "Cache-Control": "no-cache"}
        if request.headers.get("if-none-match", "").removeprefix("W/") == etag:
            return Response(status_code=304, headers=headers)
        return Response(body, media_type="application/json", headers=headers)

    recordings: dict[int, tuple[float, list]] = {}

    @app.get("/api/satellites/{norad}/recordings")
    async def satellite_recordings(norad: int = Path(ge=1, le=999_999_999)):
        """Recent passes that volunteers recorded and found good. Asked for when somebody wants to listen, then kept for an hour."""
        kept = recordings.get(norad)
        if kept and kept[0] > time.monotonic() - 3600:
            return kept[1]
        try:
            async with net.client(False) as http:
                answer = await net.fetch(http, f"https://network.satnogs.org/api/observations/?norad_cat_id={norad}&status=good&format=json")
            found = json.loads(answer.body)
            out = [{"id": o["id"], "start": o["start"], "station": o["station_name"], "mode": o["transmitter_mode"], "what": o["transmitter_description"], "hz": o["observation_frequency"],
                    "audio": o["payload"] or o["archive_url"], "url": f"https://network.satnogs.org/observations/{int(o['id'])}/"}
                   for o in found if o["norad_cat_id"] == norad and web_link(o["payload"] or o["archive_url"] or "")][:8]
        except net.FetchError as error:
            raise HTTPException(502, f"SatNOGS didn't answer: {error}") from error
        except (ValueError, KeyError, TypeError) as error:
            raise HTTPException(502, "SatNOGS answered in an unexpected way") from error
        if len(recordings) > 200:
            recordings.clear()
        recordings[norad] = (time.monotonic(), out)
        return out

    @app.get("/api/geo/countries")
    def countries():
        return FileResponse(BUNDLED / "countries.geojson", media_type="application/json", headers={"Cache-Control": "max-age=86400"})

    @app.get("/api/layer/{kind}")
    def layer(kind: str):
        if kind not in LAYERS:
            raise HTTPException(404, "No such layer")
        if kind == "incident":
            return incident_places()
        out = []
        for r in db.all("SELECT * FROM entity WHERE kind=? AND lat IS NOT NULL AND source!='usgs-history'", (kind,)):
            e = entity(r)
            if kind == "item" and "world" not in e["data"].get("views", []):
                continue
            d = e["data"]
            out.append({"id": e["id"], "title": e["title"], "lat": e["lat"], "lon": e["lon"], "precision": e["precision"], "country": e["country"],
                        "time": e["event_time"], "size": d.get("magnitude") if kind == "quake" else None, "category": d.get("category") or d.get("type") or d.get("signal_kind")})
        return out

    def incident_places():
        """An incident that hit several countries is marked in each of them."""
        out = []
        for r in db.all("SELECT * FROM entity WHERE kind='incident'"):
            e = entity(r)
            for iso in e["data"].get("countries") or []:
                if place := centre(iso):
                    out.append({"id": e["id"], "title": e["title"], "lat": place[0], "lon": place[1], "precision": "country", "country": iso,
                                "time": e["event_time"], "size": None, "category": e["data"]["type"]})
        return out

    @app.get("/api/entity/{id:path}")
    def one(id: str):
        if id.startswith("live:"):
            if not (moving := live.find(id)):
                raise HTTPException(404, "It has moved out of sight, or stopped sending")
            return moving
        e = find(id)
        c = card(e)
        c["data"] = e["data"]
        connector = ingest.connectors.get(e["source"])
        ids = e["data"].get("sources", []) if e["source"] == "satellites" else [e["source"]]
        c["provenance"] = [{k: v for k, v in ingest.connectors[i].describe().items() if k in ("id", "name", "license", "attribution", "homepage", "terms_url")} for i in ids if i in ingest.connectors]
        c["source_name"] = connector.name if connector else "CelesTrak and SatNOGS"
        c["revisions"] = [dict(r) for r in db.all("SELECT at, title, summary FROM revision WHERE entity=? ORDER BY at DESC LIMIT 20", (id,))]
        c["saved_in"] = [dict(r) for r in db.all("SELECT collection, note FROM collection_item WHERE entity=?", (id,))]
        return c

    @app.get("/api/related/{id:path}")
    def related(id: str):
        return [] if id.startswith("live:") else discovery.related(find(id))

    @app.get("/api/search")
    def search(q: str = Query(min_length=1, max_length=200), kinds: str = "", limit: int = Query(30, ge=1, le=100)):
        words = [w.replace('"', "") for w in q.split()]
        match = " ".join(f'"{w}"*' for w in words if w)
        if not match:
            return []
        wanted = [k for k in kinds.split(",") if k]
        extra = f" AND e.kind IN ({','.join('?' * len(wanted))})" if wanted else ""
        # A title match counts most, and the same words exactly most of all.
        rows = db.all(
            f"SELECT e.* FROM search s JOIN entity e ON e.id=s.id WHERE search MATCH ?{extra} "
            "ORDER BY (lower(e.title)=lower(?)) DESC, (lower(e.title) LIKE lower(?)||'%') DESC, (e.kind='satellite' AND json_extract(e.data,'$.has_elements') IS NOT 1), bm25(search,0,10,2,3) LIMIT ?",
            (match, *wanted, q.strip(), q.strip(), limit))
        found = [{k: e[k] for k in ("id", "kind", "title", "summary", "status", "country", "lat", "lon")} for e in map(entity, rows)]
        lower = q.strip().lower()
        places = [{"id": f"country:{p['iso']}", "kind": "country", "title": p["name"], "summary": p["region"], "status": "documented", "country": p["iso"], "lat": p["label"][1], "lon": p["label"][0]}
                  for p in by_iso().values() if p["name"].lower().startswith(lower) or p["iso"].lower() == lower]
        return ([] if wanted else places[:5]) + found

    # Feed

    @app.get("/api/feed")
    def feed(kinds: str = "advisory,cve,incident,news,item", country: str = "", type: str = "", sector: str = "", source: str = "", confidence: str = "",
             since: str = "", until: str = "", q: str = "", notable: bool = False, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=200)):
        wanted = [k for k in kinds.split(",") if k] or ["advisory"]
        where, args = [f"kind IN ({','.join('?' * len(wanted))})", "source!='usgs-history'"], list(wanted)
        for clause, value in (
            ("(country=? OR json_extract(data,'$.publisher_country')=? OR EXISTS (SELECT 1 FROM json_each(data,'$.countries') c WHERE kind='incident' AND c.value=?))", country.upper()), ("json_extract(data,'$.type')=?", type), ("json_extract(data,'$.sector')=?", sector),
            ("source=?", source), ("confidence=?", confidence), ("COALESCE(event_time,published)>=?", since), ("COALESCE(event_time,published)<=?", until and until + "~"),
        ):
            if value:
                where.append(clause)
                args += [value] * clause.count("?")
        if notable:
            where.append("(kind!='quake' OR json_extract(data,'$.magnitude')>=4.5)")
        if q.strip():
            where.append("id IN (SELECT id FROM search WHERE search MATCH ?)")
            args.append(" ".join(f'"{w}"*' for w in q.replace('"', "").split()))
        sql = " AND ".join(where)
        rows = db.all(f"SELECT * FROM entity WHERE {sql} ORDER BY COALESCE(event_time,published) DESC, id LIMIT ? OFFSET ?", (*args, limit, offset))
        items = [card(e) for e in map(entity, rows) if e["kind"] != "item" or "feed" in e["data"].get("views", [])]
        return {"total": db.one(f"SELECT COUNT(*) AS n FROM entity WHERE {sql}", args)["n"], "items": items, "next": offset + len(rows) if len(rows) == limit else None}

    @app.get("/api/cyber/overview")
    def overview():
        incidents = [entity(r) for r in db.all("SELECT * FROM entity WHERE kind='incident'")]
        def tally(key):
            out: dict[str, int] = {}
            for i in incidents:
                out[i["data"].get(key) or "unknown"] = out.get(i["data"].get(key) or "unknown", 0) + 1
            return sorted(out.items(), key=lambda p: -p[1])
        months = [dict(r) for r in db.all("SELECT substr(published,1,7) AS month, COUNT(*) AS n, SUM(json_extract(data,'$.ransomware')) AS ransomware FROM entity WHERE kind='cve' GROUP BY 1 ORDER BY 1")]
        return {"incidents": len(incidents), "types": tally("type"), "sectors": tally("sector"), "countries": sorted({c for i in incidents for c in i["data"].get("countries") or []}),
                "kev_months": months, "kev": sum(m["n"] for m in months), "kev_ransomware": sum(m["ransomware"] or 0 for m in months),
                "kev_week": db.one("SELECT COUNT(*) AS n FROM entity WHERE kind='cve' AND published>=date('now','-7 days')")["n"]}

    @app.get("/api/timemachine")
    def timemachine(date: str = Query(pattern=r"^\d{4}-\d{2}-\d{2}$")):
        """What had been said in public by that day, beside what is known now."""
        out = []
        for r in db.all("SELECT * FROM entity WHERE kind='incident' AND (event_time IS NULL OR event_time<=?) ORDER BY event_time DESC", (date,)):
            e = entity(r)
            then = [k for k in e["data"].get("known_at") or [] if k["date"] <= date]
            if then:
                out.append({"id": e["id"], "title": e["title"], "country": e["country"], "event_time": e["event_time"], "then": then,
                            "later": len(e["data"]["known_at"]) - len(then), "now": e["summary"]})
        flaws = db.one("SELECT COUNT(*) AS n FROM entity WHERE kind='cve' AND published<=?", (date,))["n"]
        return {"date": date, "incidents": out, "kev": flaws if date >= "2021-11-03" else None,
                "note": "Rebuilt from dated sources today. It is not a recording from that day."}

    # Discovery

    @app.get("/api/discover")
    def discover(seed: int = Query(1, ge=0, le=2**31), offset: int = Query(0, ge=0, le=2000), limit: int = Query(12, ge=1, le=50), order: str = Query("ranked", pattern="^(ranked|latest)$")):
        items = discovery.stream(seed, offset, limit) if order == "ranked" else discovery.latest(offset, limit)
        return {"items": items, "next": offset + limit if len(items) == limit else None}

    @app.get("/api/discover/surprise")
    def surprise(avoid: str = Query("", max_length=8000)):
        found = discovery.surprise([a for a in avoid.split("|") if a])
        if not found:
            raise HTTPException(404, "Nothing to find yet. The sources are still being read.")
        return found

    @app.get("/api/discover/today")
    def today():
        return discovery.today()

    @app.get("/api/discover/tour")
    def tour():
        return discovery.tour()

    @app.get("/api/country/{iso}")
    def country(iso: str):
        p = by_iso().get(iso.upper())
        if not p:
            raise HTTPException(404, "No such country")
        iso = p["iso"]
        counts = {r["kind"]: r["n"] for r in db.all("SELECT kind, COUNT(*) AS n FROM entity WHERE country=? AND source!='usgs-history' GROUP BY kind", (iso,))}
        def rows(kind, order, n, extra=""):
            return [card(entity(r)) for r in db.all(f"SELECT * FROM entity WHERE kind=? AND country=? {extra} ORDER BY {order} LIMIT {n}", (kind, iso))]
        certs = json.loads((BUNDLED / "certs.json").read_text())
        official = [card(entity(r)) for r in db.all("SELECT * FROM entity WHERE kind='advisory' AND json_extract(data,'$.publisher_country')=? ORDER BY published DESC LIMIT 5", (iso,))]
        hit = "kind='incident' AND EXISTS (SELECT 1 FROM json_each(data,'$.countries') c WHERE c.value=?)"
        incidents = [card(entity(r)) for r in db.all(f"SELECT * FROM entity WHERE {hit} ORDER BY COALESCE(event_time,published) DESC", (iso,))]
        years: dict[str, int] = {}
        for i in incidents:
            if year := (i["event_time"] or i["published"] or "")[:4]:
                years[year] = years.get(year, 0) + 1
        counts["incident"] = len(incidents)
        return p | {
            "counts": counts, "incidents": incidents, "incident_years": sorted(years.items()), "advisories": official,
            "stations": rows("station", "json_extract(data,'$.votes') DESC", 12), "signals": rows("signal", "title", 12),
            "satellites": rows("satellite", "json_extract(data,'$.has_elements') DESC, event_time DESC", 12),
            "quakes": rows("quake", "json_extract(data,'$.magnitude') DESC", 6, "AND source='usgs'"), "natural": rows("natural", "event_time DESC", 6),
            "cert": certs.get(iso), "coverage": coverage(len(incidents), p["name"]),
        }

    # Radio

    @app.get("/api/bands")
    def bands():
        return [entity(r) for r in db.all("SELECT * FROM entity WHERE kind='band' ORDER BY json_extract(data,'$.low_hz')")]

    @app.get("/api/spectrum")
    def spectrum():
        """Documented transmitters and signals as single frequencies, for drawing."""
        out = []
        for r in db.all("SELECT id, title, data FROM entity WHERE kind='satellite' AND json_extract(data,'$.has_elements')=1 AND json_extract(data,'$.transmitters[0]') IS NOT NULL"):
            for t in json.loads(r["data"])["transmitters"]:
                if t["status"] == "active":
                    out.append([t["low"], r["id"], r["title"], t["mode"] or ""])
        signals = []
        for r in db.all("SELECT id, title, data FROM entity WHERE kind='signal'"):
            for f in json.loads(r["data"]).get("frequencies_hz") or []:
                signals.append([f, r["id"], r["title"]])
        return {"satellites": sorted(out), "signals": sorted(signals)}

    @lru_cache(maxsize=1)
    def schedule(fetched: str | None):
        return [r for body in db.raw("eibi").values() for r in eibi_rows(body)]

    @app.get("/api/on-air")
    def planned(low: float = Query(ge=0, le=30_000), high: float = Query(ge=0, le=30_000)):
        """What the shortwave schedule has on the air now, between two frequencies in kHz."""
        row = db.one("SELECT last_success FROM source WHERE id='eibi'")
        return on_air(schedule(row["last_success"] if row else None), low, high, datetime.now(UTC))

    @app.websocket("/api/scanner")
    async def scanner(ws: WebSocket):
        """Spectrum and sound from one open receiver, for as long as the page is there."""
        # The guard above only sees ordinary requests, and a browser lets any page open one of these.
        host, origin = ws.headers.get("host", ""), ws.headers.get("origin")
        if (host if host.endswith("]") else host.rsplit(":", 1)[0]) not in allowed_hosts or not origin or urlsplit(origin).netloc != host:
            return await ws.close(4403)
        await ws.accept()
        # A new one takes over, so that nobody's receiver is used twice from here.
        for other in list(scanning):
            with suppress(RuntimeError, WebSocketDisconnect):
                await other.close(4409)
        for _ in range(60):
            if not scanning:
                break
            await asyncio.sleep(0.05)
        scanning.add(ws)

        async def send(message):
            await (ws.send_bytes(message) if isinstance(message, bytes) else ws.send_text(message))

        async def obey(session: Session):
            while True:
                said = await ws.receive_json()
                if "hz" in said and said.get("mode") in MODES and 0 < float(said["hz"]) <= 30e6:
                    await session.tune(float(said["hz"]), said["mode"])
                if "low" in said and 0 <= float(said["low"]) < float(said["high"]) <= 30_000:
                    await session.look(float(said["low"]), float(said["high"]))

        jobs = []
        try:
            session = Session(str((await ws.receive_json())["address"]), send)
            jobs = [asyncio.create_task(session.run()), asyncio.create_task(obey(session))]
            done, _ = await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
            for job in done:
                job.result()
        except* (ReceiverError, WebSocketDisconnect, RuntimeError, KeyError, ValueError, TypeError) as group:
            told = [e for e in flat(group) if isinstance(e, ReceiverError)]
            if told:
                try:
                    await send(json.dumps({"type": "error", "message": str(told[0])}))
                    await ws.close()
                except (RuntimeError, WebSocketDisconnect):
                    pass
        finally:
            for job in jobs:
                job.cancel()
            try:
                await asyncio.gather(*jobs, return_exceptions=True)
            finally:
                scanning.discard(ws)

    @app.get("/api/signals")
    def signals():
        return [card(entity(r)) for r in db.all("SELECT * FROM entity WHERE kind='signal' ORDER BY title")]

    # Places

    def spot(id: str) -> dict:
        place = places.get(id)
        if not place:
            raise HTTPException(404, "This place isn't being watched")
        return place

    @app.get("/api/places")
    def watched():
        return places.all()

    @app.get("/api/live")
    def live_layers():
        return live.describe()

    @app.get("/api/live/{kind}")
    async def live_layer(kind: str):
        if kind not in MOVING:
            raise HTTPException(404, "No such layer")
        return await live.layer(kind)

    @app.get("/api/places/layer")
    def places_layer():
        return [{"id": f"place:{p['id']}", "title": p["name"], "lat": p["lat"], "lon": p["lon"], "precision": "city", "country": p["country"], "time": None, "size": None, "category": None} for p in places.all()]

    @app.get("/api/places/search")
    async def find_place(q: str = Query(min_length=2, max_length=80)):
        try:
            return await places.search(q)
        except FetchError as error:
            raise HTTPException(502, f"The map's search doesn't answer: {error}") from error

    @app.post("/api/places")
    async def watch_place(body: PlaceAdd):
        place = await places.add(body.id)
        if not place:
            raise HTTPException(404, "Search for the town again, and choose it from the list")
        return place

    @app.put("/api/places/key/{source}")
    async def place_key(source: str, body: KeySet):
        """The person's own key for a source, kept in a file only they can read."""
        if not getattr({**town.SOURCES, **town.CAMERAS}.get(source), "key", None):
            raise HTTPException(404, "That source takes no key")
        places.set_key(source, body.value or None)
        return {"ok": True}

    @app.get("/api/places/{id}")
    def place_page(id: str):
        place = spot(id)
        near = {}
        for kind, reach, most in (("station", 60, 12), ("signal", 400, 6), ("quake", 400, 5), ("natural", 300, 5)):
            # A box first, which the database is quick at.
            tall = reach / 111
            rows = db.all("SELECT * FROM entity WHERE kind=? AND lat BETWEEN ? AND ?", (kind, place["lat"] - tall, place["lat"] + tall))
            found = sorted(((town.distance(place["lat"], place["lon"], r["lat"], r["lon"]), r) for r in rows), key=lambda x: x[0])
            near[kind] = [entity(r) | {"km": round(d)} for d, r in found if d <= reach][:most]
        return place | {"country_name": (by_iso().get(place["country"]) or {}).get("name"), "sources": places.sources(place), "cameras": places.cameras(place), "near": near, "channels": town.channels(place), "links": town.links(place)}

    @app.patch("/api/places/{id}")
    async def change_place(id: str, body: PlaceChange):
        spot(id)
        places.change(id, keep=body.keep, off=body.off, seen=body.seen, alarm=body.alarm.model_dump() if body.alarm else None)
        return places.get(id)

    @app.delete("/api/places/{id}")
    async def forget_place(id: str):
        spot(id)
        places.remove(id)
        return {"ok": True}

    @app.get("/api/places/{id}/feed")
    def place_feed(id: str, group: str = "", before: str | None = None):
        spot(id)
        return watch.stories(places.feed(id, group, before), spot(id)["name"])

    @app.get("/api/places/{id}/today")
    def place_today(id: str):
        return watch.today(db, id, spot(id)["name"])

    @app.post("/api/places/{id}/alarm")
    async def try_alarm(id: str):
        """Shows what an alarm looks like, clearly marked as a test."""
        await places.alarm.say(f"{spot(id)['name']}: this is a test", "Alarms from KRP.MK look like this")
        return {"ok": True}

    @app.get("/api/places/{id}/sky")
    async def place_sky(id: str):
        return await places.sky(spot(id))

    @app.get("/api/places/{id}/camera/{camera}")
    async def place_camera(id: str, camera: str):
        try:
            body, kind = await places.picture(spot(id), camera)
        except FetchError as error:
            raise HTTPException(502, str(error)) from error
        return Response(body, media_type=kind, headers={"Cache-Control": "private, max-age=15"})

    @app.get("/api/zap")
    def zap():
        return json.loads((BUNDLED / "zap.json").read_text())

    @app.get("/api/stations")
    def stations(q: str = "", country: str = "", offset: int = Query(0, ge=0), limit: int = Query(60, ge=1, le=200)):
        where, args = ["kind='station'"], []
        if country:
            where.append("country=?")
            args.append(country.upper())
        if q.strip():
            where.append("id IN (SELECT id FROM search WHERE search MATCH ?)")
            args.append(" ".join(f'"{w}"*' for w in q.replace('"', "").split()))
        sql = " AND ".join(where)
        rows = db.all(f"SELECT * FROM entity WHERE {sql} ORDER BY json_extract(data,'$.votes') DESC, id LIMIT ? OFFSET ?", (*args, limit, offset))
        return {"total": db.one(f"SELECT COUNT(*) AS n FROM entity WHERE {sql}", args)["n"], "items": [entity(r) for r in rows],
                "countries": [dict(r) for r in db.all("SELECT country, COUNT(*) AS n FROM entity WHERE kind='station' AND country IS NOT NULL GROUP BY country ORDER BY n DESC")]}

    # Collections

    @app.get("/api/collections")
    def collections():
        mine = [dict(r) | {"curated": False, "text": ""} for r in db.all(
            "SELECT c.id, c.title, c.created, COUNT(i.entity) AS count FROM collection c LEFT JOIN collection_item i ON i.collection=c.id GROUP BY c.id ORDER BY c.created")]
        return mine + discovery.collections()

    @app.post("/api/collections")
    def new_collection(body: CollectionAdd):
        id = f"my-{time.time_ns():x}"
        with db.write() as c:
            c.execute("INSERT INTO collection VALUES (?,?,?)", (id, body.title.strip(), now()))
        return {"id": id, "title": body.title.strip()}

    def own(id: str):
        row = db.one("SELECT * FROM collection WHERE id=?", (id,))
        if not row:
            raise HTTPException(404, "No such collection")
        return dict(row)

    @app.get("/api/collections/{id}")
    def collection(id: str):
        curated = discovery.collection(id)
        if curated:
            return curated
        c = own(id)
        items = []
        for r in db.all("SELECT * FROM collection_item WHERE collection=? ORDER BY added DESC", (id,)):
            row = db.one("SELECT * FROM entity WHERE id=?", (r["entity"],))
            items.append((card(entity(row)) if row else {"id": r["entity"], "title": r["title"], "gone": True}) | {"note": r["note"], "added": r["added"]})
        return c | {"curated": False, "text": "", "items": items}

    @app.delete("/api/collections/{id}")
    def delete_collection(id: str):
        own(id)
        with db.write() as c:
            c.execute("DELETE FROM collection WHERE id=?", (id,))
        return {"ok": True}

    @app.put("/api/collections/{id}/items")
    def save_item(id: str, body: ItemAdd):
        own(id)
        e = find(body.entity)
        with db.write() as c:
            c.execute("INSERT INTO collection_item VALUES (?,?,?,?,?) ON CONFLICT(collection,entity) DO UPDATE SET note=excluded.note", (id, e["id"], e["title"], body.note, now()))
        return {"ok": True}

    @app.delete("/api/collections/{id}/items")
    def drop_item(id: str, entity: str):
        own(id)
        with db.write() as c:
            c.execute("DELETE FROM collection_item WHERE collection=? AND entity=?", (id, entity))
        return {"ok": True}

    @app.get("/api/collections/{id}/export")
    def export(id: str):
        """A file to share. Anything from a private source is left out, and counted."""
        c = collection(id)
        public = [i for i in c["items"] if not i.get("gone") and i["classification"] == "public"]
        body = {"format": "krpmk-collection/1", "title": c["title"], "exported": now(), "left_out": len(c["items"]) - len(public),
                "items": [{k: i.get(k) for k in ("id", "kind", "title", "summary", "url", "lat", "lon", "event_time", "published", "status", "note")}
                          | {"attribution": getattr(ingest.connectors.get(i["source"]), "attribution", "CelesTrak; SatNOGS DB contributors (CC BY-SA)")} for i in public]}
        return JSONResponse(body, headers={"Content-Disposition": f'attachment; filename="{id}.json"'})

    # Sources

    @app.get("/api/sources")
    def sources():
        return ingest.states()

    @app.get("/api/sources/{id}/log")
    def source_log(id: str):
        return [dict(r) for r in db.all("SELECT at, ok, message FROM sync_log WHERE source=? ORDER BY at DESC LIMIT 30", (id,))]

    async def body_of(add: SourceAdd) -> bytes:
        if add.content is not None:
            return add.content.encode()
        if not add.config.url:
            raise HTTPException(422, "Give an address or a file")
        headers = {add.header: add.key} if add.header and add.key else None
        try:
            async with net.client(add.config.own_network) as http:
                return (await net.fetch(http, add.config.url, headers=headers)).body
        except net.FetchError as error:
            raise HTTPException(422, str(error)) from error

    def preview(config: CustomConfig, body: bytes) -> dict:
        connector = CustomConnector("preview", config)
        try:
            rows, mapping = connector.rows(body)
        except (ValueError, KeyError, TypeError) as error:
            return {"ok": False, "error": str(error), "fields": [], "mapping": config.mapping, "items": [], "count": 0}
        fields = list(dict.fromkeys(k for r in rows[:20] for k in r))[:60]
        out = {"fields": fields, "mapping": mapping, "sample": {k: str(v)[:120] for k, v in (rows[0] if rows else {}).items()}}
        try:
            records = connector.parse({"body": body})
        except (ValueError, KeyError, TypeError) as error:
            return out | {"ok": False, "error": str(error), "items": [], "count": 0}
        return out | {"ok": True, "error": None if records else "It can be read, but it's empty right now.", "count": len(records), "located": sum(r.lat is not None for r in records),
                      "dated": sum(r.published is not None for r in records), "items": [r.dict() for r in records[:6]]}

    @app.post("/api/sources/test")
    async def test_source(add: SourceAdd):
        body = await body_of(add)
        return await asyncio.to_thread(preview, add.config, body)

    @app.post("/api/sources")
    async def add_source(add: SourceAdd):
        if add.config.url and add.content is None:
            net_problem = None
            try:
                net.check_url(add.config.url)
            except net.FetchError as error:
                net_problem = str(error)
            if net_problem:
                raise HTTPException(422, net_problem)
        body = await body_of(add)
        result = await asyncio.to_thread(preview, add.config, body)
        if not result["ok"]:
            raise HTTPException(422, result["error"])
        return {"id": await asyncio.to_thread(ingest.add, add.config, body, add.header, add.key)}

    @app.post("/api/sources/import")
    async def import_file(config: str = Form(max_length=20_000), file: UploadFile = File()):
        body = await file.read(MAX_IMPORT + 1)
        if len(body) > MAX_IMPORT:
            raise HTTPException(413, "The file is larger than 20 MB")
        try:
            parsed = CustomConfig(**(json.loads(config) | {"url": None}))
        except (ValueError, ValidationError) as error:
            raise HTTPException(422, str(error)) from error
        result = await asyncio.to_thread(preview, parsed, body)
        if not result["ok"]:
            raise HTTPException(422, result["error"])
        return {"id": await asyncio.to_thread(ingest.add, parsed, body, None, None)}

    def known(id: str):
        if id not in ingest.connectors:
            raise HTTPException(404, "No such source")

    @app.patch("/api/sources/{id}")
    async def change_source(id: str, change: SourceChange):
        known(id)
        await asyncio.to_thread(ingest.update, id, change.enabled, change.interval)
        ingest._wake.set()
        return {"ok": True}

    @app.post("/api/sources/{id}/sync")
    async def sync_source(id: str):
        known(id)
        row = db.one("SELECT last_success, enabled FROM source WHERE id=?", (id,))
        if not ingest.connectors[id].urls:
            raise HTTPException(409, "This source is a file. Import it again to update it.")
        if not row["enabled"]:
            raise HTTPException(409, "Turn the source on first")
        # Public services ask people not to hammer them, and pressing a button repeatedly is hammering.
        if row["last_success"] and not id.startswith("user-"):
            from datetime import UTC, datetime
            minutes = (datetime.now(UTC) - datetime.fromisoformat(row["last_success"])).total_seconds() / 60
            least = 120 if id.startswith("celestrak") else 5
            if minutes < least:
                raise HTTPException(429, f"Read {minutes:.0f} minutes ago. This source can be asked again in {least - minutes:.0f} minutes.")
        if id not in ingest.syncing:
            ingest.start(id)
        return {"ok": True}

    @app.delete("/api/sources/{id}")
    async def delete_source(id: str):
        known(id)
        if not id.startswith("user-"):
            raise HTTPException(409, "Built-in sources can be turned off, not removed")
        await asyncio.to_thread(ingest.remove, id)
        return {"ok": True}

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
    def missing(rest: str):
        raise HTTPException(404, "No such address")

    web = web_dir()
    if web:
        app.mount("/", StaticFiles(directory=web, html=True))
    return app


def coverage(incidents: int, name: str) -> str:
    if not incidents:
        return f"No incidents from {name} are in this archive. That says something about the archive, not that {name} is safe."
    return f"{incidents} incident{'s' if incidents != 1 else ''} in a small, hand-picked archive. The number can't be compared between countries: reporting rules, language and selection decide what gets in."
