"""Why something is interesting, worked out from its own data and nothing else."""

import re
from datetime import UTC, date, datetime

from .geo import by_iso

SOURCE_NAMES = {"satellites": "CelesTrak and SatNOGS"}


def country_name(iso: str | None) -> str | None:
    p = by_iso().get(iso or "")
    return p["name"] if p else None


def age_days(e: dict) -> float | None:
    when = e["published"] or e["event_time"]
    if not when:
        return None
    t = datetime.fromisoformat(when)
    return (datetime.now(UTC) - (t if t.tzinfo else t.replace(tzinfo=UTC))).total_seconds() / 86400


def why(e: dict) -> tuple[str, float]:
    """The most notable thing about it, and how notable from 0 to 1."""
    d = e["data"]
    found: list[tuple[float, str]] = []
    add = lambda score, text: found.append((score, text))
    kind = e["kind"]
    if kind == "satellite":
        active = [t for t in d["transmitters"] if t["status"] == "active"]
        years = (date.today() - date.fromisoformat(d["launched"])).days // 365 if d["launched"] else None
        if years and years >= 25 and active and d["has_elements"]:
            add(0.7 + min(years, 60) / 250, f"Launched {years} years ago, and still listed with an active transmitter.")
        elif years and years >= 40 and d["has_elements"]:
            add(0.65, f"It has been going round Earth for {years} years.")
        if d["category"] == "stations":
            if re.match(r"ISS \(ZARYA\)|CSS \(TIANHE", e["title"]):
                add(0.95, "A space station where crews live and work, passing overhead many times a day.")
            else:
                add(0.52, "CelesTrak files it with the space stations: a module, a visiting craft, or something released from one.")
        if d.get("orbit") == "HEO":
            add(0.62, f"Its orbit is far from round: it swings from {d['perigee_km']:,} km out to {d['apogee_km']:,} km.")
        if d.get("perigee_km") is not None and d["perigee_km"] < 300 and d.get("orbit") == "LEO":
            add(0.55, f"At {d['perigee_km']} km it skims the upper atmosphere, which slowly drags it down.")
        if active:
            add(0.5, f"It has {len(active)} documented active transmitter{'s' if len(active) != 1 else ''} you can look up.")
        if d.get("decayed"):
            add(0.35, f"It re-entered on {d['decayed']}. Its record remains.")
        if d.get("orbit") == "GEO":
            add(0.3, "It turns with Earth, so from the ground it stays nearly still in the sky.")
        add(0.1, "One of the objects people have put in orbit and still keep track of.")
    elif kind == "quake":
        m = d["magnitude"]
        if d["tsunami"]:
            add(0.85, "USGS links it to tsunami information. The local authority says whether there is a warning.")
        if m >= 7:
            add(0.9, "Around fifteen earthquakes a year anywhere on Earth are this strong.")
        elif m >= 6:
            add(0.7, "Strong enough to do damage near where it struck.")
        if (d["depth_km"] or 0) > 300:
            add(0.72, f"It started {d['depth_km']:.0f} km down, deep in a plate that is sinking into the mantle.")
        add(0.15 + max(0, m - 2.5) / 10, "One of the movements the world's seismographs picked up.")
    elif kind == "natural":
        scores = {"volcanoes": (0.75, "A volcano with activity reported and not yet closed."), "severeStorms": (0.75, "A storm being tracked as it moves."),
                  "seaLakeIce": (0.7, "Ice big enough to have its own name and be followed for years."), "floods": (0.65, "A flood being followed from several sources."),
                  "wildfires": (0.3, "An open wildfire report."), "dustHaze": (0.6, "Dust or haze large enough to see from space.")}
        add(*scores.get(d["category"], (0.5, "An open natural event.")))
    elif kind == "cve":
        gap = int(e["published"][:4]) - int(d["cves"][0].split("-")[1]) if e["published"] else 0
        if gap >= 5:
            add(0.75, f"The flaw got its number {gap} years before CISA listed it as exploited. Old holes stay useful.")
        if d["ransomware"]:
            add(0.7, "Known to have been used in ransomware campaigns.")
        add(0.45, "CISA has evidence that someone has used it. Most vulnerabilities never get that far.")
    elif kind == "advisory":
        add(0.5, f"An official warning from {d.get('publisher')}.")
    elif kind == "incident":
        first = (d.get("consequences") or [None])[0]
        add(0.7, f"What it led to: {first[0].lower() + first[1:] if first[1:2].islower() else first}" if first else "Documented, with sources you can read.")
    elif kind == "station":
        name = country_name(e["country"])
        add(0.4, f"A live broadcast from {name}, straight from the station." if name else "A live broadcast, straight from the station.")
    elif kind == "signal":
        first = (d.get("facts") or [None])[0]
        add(0.75, first or "A documented signal.")
    elif kind == "band":
        add(0.45, "A piece of the spectrum with its own job.")
    elif kind == "spaceweather":
        kp = d.get("kp")
        add(0.75 if kp and kp >= 5 else 0.4, "The Sun is disturbing Earth's magnetic field enough to call it a storm." if kp and kp >= 5 else "What the Sun is doing to Earth right now.")
    elif kind == "news":
        add(0.25, "Being reported now. Not checked by anyone here.")
    else:
        add(0.4, f"From your source “{d.get('source_name', '')}”.")
    score, text = max(found)
    return text, score


def how(e: dict) -> str:
    """How we know it."""
    d, kind = e["data"], e["kind"]
    if kind == "satellite":
        if d["has_elements"]:
            return f"Position computed on your computer from orbital elements dated {d['epoch'][:10]}. It is not telemetry from the satellite."
        return "From the SatNOGS database. No current orbital elements, so no position."
    if kind == "quake":
        return f"Located by seismographs and {'reviewed by a seismologist' if d['review'] == 'reviewed' else 'calculated automatically, not yet reviewed'}."
    if kind == "natural":
        return "Collected by NASA EONET from the linked source. The point is where it was last reported."
    if kind == "cve":
        return "On CISA's list because of evidence of use. It doesn't say who was hit."
    if kind == "advisory":
        return f"Published by {d.get('publisher')}."
    if kind == "incident":
        return f"Compiled from {len(d.get('sources', []))} linked source{'s' if len(d.get('sources', [])) != 1 else ''}, checked {d.get('verified_on')}. The place is where the affected organisation is, not the attacker."
    if kind == "station":
        return f"Listed by volunteers in Radio Browser. The stream last worked {d['last_check'][:10]}." if d.get("last_check") else "Listed by volunteers in Radio Browser."
    if kind in ("signal", "band"):
        return "Reference material with linked sources. It doesn't show that the signal is on the air now."
    if kind == "spaceweather":
        return "Measured by magnetometers on the ground." if d.get("kp") is not None else "Issued by NOAA's Space Weather Prediction Center."
    if kind == "news":
        return f"A headline from {d.get('publisher')}, found by GDELT. Read the article before you rely on it."
    return "From a source you added."
