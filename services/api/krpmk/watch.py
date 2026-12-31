"""Makes sense of what a watched town's sources say: what belongs together, what is unusual, and what is worth a tap on the shoulder."""

import asyncio
import html
import json
import logging
import re
import shutil
from collections import Counter
from datetime import UTC, datetime, timedelta

from .models import iso

log = logging.getLogger("krpmk.watch")
WEIGHT = {"official": 0, "media": 1, "talk": 2}

# Things most people would want to be told about at once.
SERIOUS = re.compile(
    r"\b(mord(?!en\b|or)|mörda|dråp|skottloss|skjutning|skjuten|skjutna|ihjälskj|sprängning|sprängd|sprängdåd|explosion|detonation|knivdåd|knivhugg|knivsk|terror|evakuer|gisslan|storbrand|viktigt meddelande|"
    r"murder|homicide|shooting|gunman|shot dead|bombing|stabbing|stabbed|hostage|evacuat|terror)", re.I)
COMMON = set("""och eller som för med från efter till under över mot vid har hade ska kan inte den det att ett man han hon var blev blir sina sitt sin polis polisen polisens säger uppger enligt just nu här där
    the and for with from after over into was were has have had will not that this police says said say man woman new who its his her their are been about more than out live latest breaking news""".split())


def words(text: str, town: str) -> set[str]:
    """The words that tell one event from another, shortened so that endings don't matter."""
    skip = COMMON | set(re.findall(r"\w+", town.lower()))
    found = re.findall(r"[^\W\d_]{3,}|\d{2,}", re.sub(r"https?://\S+", "", text.lower()))
    return {w[:6] for w in found if w not in skip and not any(w.rstrip("s") == t for t in skip)}


def alike(a: set[str], b: set[str]) -> bool:
    both = len(a & b)
    return both >= 5 or both >= 3 and both / min(len(a), len(b)) > 0.6


def stories(items: list[dict], town: str, hours: int = 36) -> list[dict]:
    """The same items, with those about the same event folded under the most reliable of them. Newest first, as they came."""
    groups: list[dict] = []
    for i in items:
        w, at = words(i["title"], town), datetime.fromisoformat(i["at"].replace("Z", "+00:00"))
        for g in groups:
            # Two reports from the police are two events; two papers may well be one.
            if i["source"] == g["items"][0]["source"] and i["trust"] == "official":
                continue
            if abs(g["at"] - at) < timedelta(hours=hours) and any(alike(w, x) for x in g["words"]):
                g["items"].append(i)
                g["words"].append(w)
                break
        else:
            groups.append({"items": [i], "words": [w], "at": at})
    out = []
    for g in groups:
        lead, *rest = sorted(g["items"], key=lambda i: WEIGHT[i["trust"]])
        out.append(lead | {"also": rest})
    return out


NAMES = {"police": "police reports", "accident": "road accidents and hindrances", "news": "headlines", "forum": "forum threads", "post": "posts"}


def today(db, place: str, town: str) -> dict:
    """The last 24 hours, against what is usual here. Usual is only said when there are enough days to know."""
    end = datetime.now(UTC)
    rows = [dict(r) for r in db.all("SELECT source, id, kind, trust, title, at, first_seen, crime, url FROM place_item WHERE place=? AND at>=? AND source!='police-uk' ORDER BY at DESC", (place, iso(end - timedelta(days=15))))]
    group = lambda r: "accident" if r["source"] == "trafikverket-roads" else {"police": "police", "news": "news", "forum": "forum", "post": "post"}.get(r["kind"])
    day = iso(end - timedelta(days=1))
    fresh = Counter(group(r) for r in rows if r["at"] >= day)
    counts = []
    for kind, name in NAMES.items():
        old = sorted(r["at"] for r in rows if group(r) == kind and r["at"] < day)
        # Days from the oldest one known: before that nothing was read, which is not the same as nothing happening.
        days = (end - timedelta(days=1) - datetime.fromisoformat(old[0].replace("Z", "+00:00"))).total_seconds() / 86400 if old else 0
        usual = round(len(old) / days, 1) if days >= 5 and kind in ("police", "accident", "news") else None
        n = fresh.get(kind, 0)
        if n or usual:
            counts.append({"kind": kind, "name": name, "count": n, "usual": usual, "unusual": usual is not None and n >= 4 and n > usual * 1.8})
    serious = [r for r in stories([r | {"source_name": r["source"]} for r in rows if r["at"] >= day and r["trust"] != "talk"], town) if SERIOUS.search(r["title"])]
    return {"counts": counts, "serious": [{"title": s["title"], "url": s["url"], "at": s["at"], "sources": 1 + len({a["source"] for a in s["also"]} - {s["source"]})} for s in serious[:4]]}


DEFAULT = {"serious": True, "crime": False, "words": []}


def rules(raw: str | None) -> dict:
    return DEFAULT | (json.loads(raw) if raw else {})


def reason(i: dict, want: dict) -> str | None:
    """Why somebody should be told about this one, or None."""
    text = f"{i['title']} {i['text']}"
    for w in want["words"]:
        if re.search(rf"(?<!\w){re.escape(w)}", text, re.I):
            return f"“{w}”"
    # Talk never sets off anything but the person's own words: it hasn't been checked by anyone.
    if i["trust"] == "talk":
        return None
    if want["serious"] and (i.get("urgent") or SERIOUS.search(i["title"]) or i["source"] == "police-se" and SERIOUS.search(text)):
        return "Serious"
    if want["crime"] and (i["kind"] == "police" or i["crime"]):
        return "Crime"
    return None


class Alarm:
    """Says it on the desktop, once for each event."""

    def __init__(self, announce):
        self.announce = announce
        self.told: list[tuple[datetime, str, set[str]]] = []

    def pick(self, place: dict, fresh: list[dict], want: dict) -> list[tuple[str, dict]]:
        recent = datetime.now(UTC) - timedelta(hours=12)
        self.told = [t for t in self.told if t[0] > recent]
        out = []
        for i in fresh:
            why = reason(i, want)
            if not why or i["at"] < iso(recent):
                continue
            w = words(i["title"], place["name"])
            if any(p == place["id"] and (w == x or alike(w, x)) for _, p, x in self.told) and i["source"] not in ("police-se", "vma"):
                continue
            self.told.append((datetime.now(UTC), place["id"], w))
            out.append((why, i))
        return out

    async def tell(self, place: dict, found: list[tuple[str, dict]]):
        for why, i in found[:3]:
            note = "Unconfirmed. " if i["trust"] == "talk" else ""
            await self.say(f"{place['name']}: {i['title']}", f"{why} · {note}{i['source_name']}", urgent=bool(i.get("urgent")))
        if len(found) > 3:
            await self.say(f"{place['name']}: {len(found) - 3} more", "Open KRP.MK to read them")
        if found:
            self.announce({"type": "alarm", "source": f"place:{place['id']}", "state": "alarm", "title": f"{place['name']}: {found[0][1]['title']}"})

    async def say(self, title: str, text: str, urgent: bool = False):
        program = shutil.which("notify-send")
        if not program:
            return
        try:
            # The text comes from outside: no shell, nothing that reads as an option, and no markup.
            p = await asyncio.create_subprocess_exec(program, "-a", "KRP.MK", "-i", "krpmk", "-u", "critical" if urgent else "normal", "--", title[:160], html.escape(text[:300], quote=False), stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
            await asyncio.wait_for(p.wait(), 5)
        except (OSError, TimeoutError):
            log.warning("The desktop didn't take the notification")
