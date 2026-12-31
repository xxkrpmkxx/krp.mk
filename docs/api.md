# API

Served under `/api` on the local server, described in full at `/api/openapi.json`. Changing anything needs the header `X-KRPMK: 1`.

| Method | Path | Takes |
| --- | --- | --- |
| GET | `/api/status` | – |
| GET | `/api/theme` | – |
| GET | `/api/events` | – |
| GET | `/api/satellites/elements` | – |
| GET | `/api/geo/countries` | – |
| GET | `/api/layer/{kind}` | `kind` |
| GET | `/api/entity/{id}` | `id` |
| GET | `/api/related/{id}` | `id` |
| GET | `/api/search` | `q`, `kinds`, `limit` |
| GET | `/api/feed` | `kinds`, `country`, `type`, `sector`, `source`, `confidence`, `since`, `until`, `q`, `notable`, `offset`, `limit` |
| GET | `/api/cyber/overview` | – |
| GET | `/api/timemachine` | `date` |
| GET | `/api/discover` | `seed`, `offset`, `limit`, `order` |
| GET | `/api/discover/surprise` | `avoid` |
| GET | `/api/discover/today` | – |
| GET | `/api/discover/tour` | – |
| GET | `/api/country/{iso}` | `iso` |
| GET | `/api/bands` | – |
| GET | `/api/on-air` | `low`, `high` in kHz: what the shortwave schedule has on the air now |
| WebSocket | `/api/scanner` | Spectrum and sound from one KiwiSDR. Send `{"address"}` first, then `{"hz","mode"}` or `{"low","high"}` |
| GET | `/api/places/search` | `q`: towns by name |
| GET, POST | `/api/places` | The watched towns. Post `{"id"}` from a search to watch one |
| GET, PATCH, DELETE | `/api/places/{id}` | Everything around it. Patch `keep`, `off`, `seen`, `alarm` |
| GET | `/api/places/{id}/feed` | `group` is empty, `crime`, `official`, `media` or `talk`; `before` for older |
| GET | `/api/places/{id}/today` | The last 24 hours by kind, and what is usual |
| POST | `/api/places/{id}/alarm` | Shows a test notification |
| GET | `/api/live`, `/api/live/{kind}` | What moves: `plane`, `ship`, `train`, `jamming`, `outage`, `fire` |
| GET | `/api/places/{id}/sky` | Weather, aircraft and ships now |
| PUT | `/api/places/key/{source}` | `{"value"}`: your own key. It is never given back |
| GET | `/api/spectrum` | – |
| GET | `/api/signals` | – |
| GET | `/api/stations` | `q`, `country`, `offset`, `limit` |
| GET | `/api/collections` | – |
| POST | `/api/collections` | JSON |
| GET | `/api/collections/{id}` | `id` |
| DELETE | `/api/collections/{id}` | `id` |
| PUT | `/api/collections/{id}/items` | `id` |
| DELETE | `/api/collections/{id}/items` | `id`, `entity` |
| GET | `/api/collections/{id}/export` | `id` |
| GET | `/api/sources` | – |
| POST | `/api/sources` | JSON |
| GET | `/api/sources/{id}/log` | `id` |
| POST | `/api/sources/test` | JSON |
| POST | `/api/sources/import` | JSON |
| PATCH | `/api/sources/{id}` | `id` |
| DELETE | `/api/sources/{id}` | `id` |
| POST | `/api/sources/{id}/sync` | `id` |

`/api/events` is a stream of server-sent events that says when a source has been read.
