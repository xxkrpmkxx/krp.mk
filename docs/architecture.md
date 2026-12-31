# Architecture

```text
sources ──> net.py ──> connector.parse() ──> SQLite ──> FastAPI ──> React
            limits,     bytes to Records      + FTS5     /api        Cesium globe
            SSRF guard  (no network here)                            SGP4 in a worker
```

| Part | Where | Job |
| --- | --- | --- |
| Connectors | `services/api/krpmk/connectors/` | One class for each source: address, terms, interval, and `parse()` |
| Scheduler | `ingest.py` | Reads each source when due, with conditional requests, growing pauses after failures, and respect for `Retry-After` |
| Fetching | `net.py` | Size and time limits, and refusal of private addresses at connection time |
| Store | `db.py` | One SQLite file, full-text search, revisions |
| Insight | `insights.py`, `discovery.py` | "Why it's interesting", related records, the mixed stream. Rules on facts in the record, no language model |
| Places | `places.py`, `watch.py` | What is read around a town; stories, the usual day, and alarms |
| What moves | `live.py` | Aircraft, ships, trains, fires, outages and GPS trouble, kept in memory only |
| API | `app.py` | Read endpoints, collections, sources, and the event stream |
| Interface | `apps/web/src/` | `views/` for pages, `globe/` for the map, `ui/` for shared parts |

## Choices

- **SQLite, not PostgreSQL.** One person, one computer, tens of thousands of records. It starts without Docker. PostGIS becomes worthwhile with shared installations or heavy geographic queries.
- **Satellites are calculated in the browser.** The server sends orbits once; a worker works out positions with SGP4. Moving the time needs no requests.
- **Parsing is apart from fetching.** `parse()` takes bytes, so every connector is tested without a network.
- **A failing source affects only itself.** What it said before stays, marked as old.
- **The server sleeps with the window.** With `--idle-exit` it stops when nobody is looking.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `KRPMK_PORT` | `47808` | |
| `KRPMK_HOST` | `127.0.0.1` | |
| `KRPMK_ALLOWED_HOSTS` | – | More host names to answer to, with commas |
| `KRPMK_DATA` | `~/.local/share/krpmk` | Database and keys |
| `KRPMK_USER_AGENT` | a general name | What sources see |
