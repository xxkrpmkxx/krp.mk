"""Which country a point is in, from the bundled Natural Earth borders."""

import json
from functools import lru_cache

from .config import BUNDLED


@lru_cache(maxsize=1)
def _countries():
    out = []
    for f in json.loads((BUNDLED / "countries.geojson").read_text())["features"]:
        g = f["geometry"]
        polygons = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        shapes = []
        for rings in polygons:
            xs = [p[0] for p in rings[0]]
            ys = [p[1] for p in rings[0]]
            shapes.append(((min(xs), min(ys), max(xs), max(ys)), rings))
        out.append((f["properties"], shapes))
    return out


@lru_cache(maxsize=1)
def by_iso() -> dict[str, dict]:
    """Country facts by code. The main territory wins where a code repeats."""
    out: dict[str, dict] = {}
    for p, _ in _countries():
        if p["iso"] and p["population"] > out.get(p["iso"], {"population": -1})["population"]:
            out[p["iso"]] = p
    return out


def _inside(x: float, y: float, ring) -> bool:
    hit = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def country_at(lat: float | None, lon: float | None) -> str | None:
    """The code of the country on whose land the point lies; None at sea."""
    if lat is None or lon is None:
        return None
    for p, shapes in _countries():
        for (x0, y0, x1, y1), rings in shapes:
            if x0 <= lon <= x1 and y0 <= lat <= y1 and _inside(lon, lat, rings[0]):
                if not any(_inside(lon, lat, hole) for hole in rings[1:]):
                    return p["iso"]
    return None


def centre(iso: str | None) -> tuple[float, float] | None:
    p = by_iso().get(iso or "")
    return (p["label"][1], p["label"][0]) if p else None


def valid_point(lat, lon) -> tuple[float, float] | None:
    try:
        lat, lon = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (lat == 0 and lon == 0):
        return None
    return lat, lon
