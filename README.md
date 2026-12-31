# KRP.MK Radio & Intelligence

An observatory for open information: satellites, radio, earthquakes, natural events and cyber incidents on one globe, each with its source, its date and a thread to follow.

![The globe with the orbit of the space station, layers on the left and details on the right](docs/screenshot.png)

It runs on your own computer, works without an account or an API key (a few extra sources take a free one of your own), and stores everything in one local database.

## What it does

- **World** – a globe or a flat map with satellites, earthquakes, natural events, documented cyber incidents and notable signals. Turn on military aircraft, ships, trains, fires seen from space, internet outages and places where aircraft lose GPS. Click a country for its profile. The timeline goes back a week and two days ahead.
- **Places** – name a town and watch it: police reports, local news, forums, posts, warnings, traffic, live cameras, radio, aircraft, ships and trains, gathered in one feed. Everything says who said it, and talk nobody has checked is marked unconfirmed. Reports about the same event are folded together, the last 24 hours are compared with what is usual there, and serious events can be told on the desktop. Keeps collecting with the window closed, if you like.
- **Zap** – press *Next* and see what's out there: Russian shortwave signals live, numbers stations, sounds from the deep, Earth from the space station, Everest, volcanoes, reefs. Pick a theme, or take everything.
- **Scan** – a real antenna listens through a band and stops at everything it finds, with a live waterfall. The app says who it probably is. Click anywhere in the picture to listen there.
- **Space** – around 19 000 satellites, calculated from published orbits, with transmitters, orbits and when each next passes over a place you choose.
- **Radio** – 5 000 stations with open streams, a guide to who uses which frequencies, notable signals, and a live receiver inside the app: press *Listen live* on a signal, or type any frequency up to 30 MHz.
- **Cyber** – flaws being exploited now, national advisories, a hand-checked archive of incidents, and a time machine showing what was known on a given day.
- **Discover** – real things from the sources, mixed. Every one leads to others. *Surprise me* picks one.
- **Lab** – how information is laid on a radio wave. Made up and marked DEMO.
- **Sources** – where everything comes from, on which terms, and whether it is working. Add your own feed, JSON, CSV or GeoJSON ([guide](docs/own-sources.md)).

## Install

### Omarchy and other Arch desktops

Needs `uv`, and Node 24 with npm (or `mise`, which fetches it) to build.

```bash
git clone https://github.com/xxkrpmkxx/krp.mk && cd krp.mk
bin/install          # into ~/.local, then find KRP.MK in the app launcher
bin/uninstall        # takes it away; what you saved stays
```

For a button in the Omarchy bar, see [omarchy-krpmk](https://github.com/xxkrpmkxx/omarchy-krpmk).

`krpmk` starts a local server and opens a window. The server stops by itself 15 minutes after the last window closes. `krpmk stop` stops it now, and `krpmk status` says whether it runs.

### Docker

```bash
docker compose -f infra/compose.yaml up --build
```

Then open <http://127.0.0.1:47808>. There are no user accounts, so it is reachable from this computer only. Read [SECURITY.md](SECURITY.md) before changing that.

## Shortcuts

Press `?` in the app for the full list.

| Key | Does |
| --- | --- |
| `Ctrl K` | Search or run a command |
| `1` – `9` | Go to a view |
| `→` / `←` | Next / previous channel in Zap and Scan |
| `Space` | Stay on a station in Scan, or go on |
| `L` / `F` | Layers / feed |
| `N` | Back to now |
| `Esc` | Close details |

## What it does not do

It has no part in jamming, breaking in, tracking people or striking back. It draws no attack lines between countries, because open sources seldom document both ends. It reads no leak sites and gets round no logins. Positions of satellites are calculated, not received. Live radio comes from other people's receivers. No receiver hardware of your own is supported yet, and the app says so.

A country with nothing listed is a country with nothing *in these sources*, not a safe one.

## Development

```bash
bin/build            # the interface
bin/test             # API, interface and browser tests, on invented data
```

See [docs/architecture.md](docs/architecture.md), [docs/api.md](docs/api.md), [docs/data-model.md](docs/data-model.md), [docs/sources.md](docs/sources.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

The code is under [AGPL-3.0](LICENSE). The data is not ours: each source keeps its own terms, listed in [docs/sources.md](docs/sources.md). The hand-written archive is CC BY 4.0.
