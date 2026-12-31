"""One session on somebody else's KiwiSDR: its spectrum and its sound.

KiwiSDR lets other programs in when its owner has left room for them, and says how
many in /status. That is asked first and respected. One receiver is used at a time,
only while a page is open and listening, and under this program's own name.
"""

import asyncio
import ipaddress
import json
import re
import struct
import time
from urllib.parse import unquote, urlsplit

import websockets

from . import net
from .config import USER_AGENT

MODES = {"am": (-4500, 4500), "usb": (300, 2700), "lsb": (-2700, -300), "cw": (300, 700), "fm": (-6000, 6000)}
SPAN = 30_000.0
NAME = "osint-observatory"


class ReceiverError(Exception):
    pass


def place(address: str) -> tuple[str, int, bool]:
    """Host, port, and whether the person has named a machine on their own network."""
    parts = urlsplit(address)
    if parts.scheme != "http" or not parts.hostname or parts.username:
        raise ReceiverError("A KiwiSDR's address looks like http://example.org:8073")
    try:
        own = not net.is_public(parts.hostname)
    except ValueError:
        own = parts.hostname.endswith(".local")
    return parts.hostname, parts.port or 80, own


def room(status: str) -> str:
    """The receiver's name, or an error that says why it can't be used."""
    said = dict(line.split("=", 1) for line in status.splitlines() if "=" in line)
    if "users_max" not in said:
        raise ReceiverError("This doesn't look like a KiwiSDR")
    if said.get("offline") == "yes":
        raise ReceiverError("The receiver is switched off right now")
    if said.get("ext_api") == "0":
        raise ReceiverError("The owner doesn't let other programs use this receiver. Open it in its own window instead.")
    if int(said.get("users", 0)) >= int(said["users_max"]):
        raise ReceiverError("Every place on this receiver is taken. Try again in a while.")
    return said.get("name", "KiwiSDR")


def tuning(hz: float, mode: str) -> str:
    low, high = MODES[mode]
    khz = hz / 1000 - (0.5 if mode == "cw" else 0)
    return f"SET mod={'nbfm' if mode == 'fm' else mode} low_cut={low} high_cut={high} freq={khz:.3f}"


def window(low: float, high: float) -> tuple[int, float]:
    """The closest zoom that shows all of a band, and its middle, in kHz."""
    width = max(high - low, 1)
    zoom = 0
    while zoom < 11 and SPAN / 2 ** (zoom + 1) >= width:
        zoom += 1
    half = SPAN / 2 ** zoom / 2
    return zoom, min(SPAN - half, max(half, (low + high) / 2))


def refusal(name: str, value: str | None) -> str | None:
    if name == "too_busy":
        return "Every place on this receiver is taken. Try again in a while."
    if name == "badp" and value != "0":
        return "You can only be connected once at a time to this receiver." if value == "5" else "This receiver needs a password, or its open places are taken."
    if name == "down":
        return "The receiver is closed right now"
    if name == "ip_limit":
        return "You have used up today's time on this receiver. Choose another one."
    if name == "inactivity_timeout":
        return "The receiver stopped because nothing had been changed for a while"
    if name == "redirect":
        return "The receiver sends visitors elsewhere: " + unquote(value or "")
    return None


class Session:
    """Runs until the page goes away. send() gets bytes for spectrum and sound, and text for the rest."""

    def __init__(self, address: str, send):
        self.address, self.send = address, send
        self.host, self.port, self.own = place(address)
        self.tuned, self.view = tuning(4_625_000, "usb"), window(4600, 4650)
        self.sockets: dict[str, websockets.ClientConnection] = {}

    async def run(self):
        async with net.client(self.own) as http:
            try:
                answer = await net.fetch(http, f"http://{self.host}:{self.port}/status", max_bytes=20_000)
            except net.FetchError as error:
                raise ReceiverError(f"The receiver doesn't answer: {error}") from error
        name = room(answer.body.decode(errors="replace"))
        await self.send(json.dumps({"type": "connected", "name": name}))
        stamp = int(time.time() * 1000) % 10**10
        async with asyncio.TaskGroup() as group:
            group.create_task(self._stream(stamp, "SND"))
            await asyncio.sleep(0.4)
            group.create_task(self._stream(stamp, "W/F"))

    async def tune(self, hz: float, mode: str):
        self.tuned = tuning(hz, mode)
        if ws := self.sockets.get("SND"):
            await ws.send(self.tuned)

    async def look(self, low: float, high: float):
        self.view = window(low, high)
        if ws := self.sockets.get("W/F"):
            await ws.send("SET zoom=%d cf=%.3f" % self.view)

    async def _connect(self, path: str):
        # The name is looked up and checked here, and the connection goes to the address that was checked.
        addresses = await net.GuardedBackend._lookup(self.host, self.port)
        if not self.own and not all(net.is_public(a) for a in addresses):
            raise ReceiverError("The address leads into a private network")
        # An address of the older kind first: many receivers at home have only that.
        address = sorted(addresses, key=lambda a: ipaddress.ip_address(a).version)[0]
        return websockets.connect(f"ws://{self.host}:{self.port}{path}", host=address, port=self.port, max_size=2**20, compression=None,
                                  user_agent_header=USER_AGENT, open_timeout=12, proxy=None)

    async def _stream(self, stamp: int, which: str):
        try:
            async with await self._connect(f"/{stamp}/{which}") as ws:
                await ws.send("SET auth t=kiwi p=")
                kept = 0.0
                async for message in ws:
                    data = message if isinstance(message, bytes) else message.encode()
                    if data[:3] == b"MSG":
                        await self._heed(ws, which, data[4:].decode(errors="replace"))
                    elif data[:3] == b"SND" and len(data) > 10:
                        level = struct.unpack(">H", data[8:10])[0] * 0.1 - 127
                        # Most significant byte first on the wire, the other way round in browsers.
                        pcm = bytearray(data[10:])
                        pcm[0::2], pcm[1::2] = pcm[1::2], pcm[0::2]
                        await self.send(b"A\0\0\0" + struct.pack("<f", level) + bytes(pcm))
                    elif data[:3] == b"W/F" and len(data) > 16:
                        start, flags = struct.unpack("<II", data[4:12])
                        zoom = flags & 0xFFFF
                        low = start * SPAN / 2**14 / 1024
                        await self.send(b"W\0\0\0" + struct.pack("<ff", low, SPAN / 2**zoom) + data[16:])
                    if time.monotonic() - kept > 2:
                        kept = time.monotonic()
                        await ws.send("SET keepalive")
        except (OSError, websockets.WebSocketException, TimeoutError) as error:
            raise ReceiverError(f"The connection to the receiver broke: {error}") from error
        raise ReceiverError("The receiver ended the session. Its owner may limit how long one can stay.")

    async def _heed(self, ws, which: str, text: str):
        for pair in text.split():
            name, _, value = pair.partition("=")
            if problem := refusal(name, value):
                raise ReceiverError(problem)
            if name == "sample_rate" and which == "SND" and re.fullmatch(r"[\d.]+", value):
                await self.send(json.dumps({"type": "rate", "rate": float(value)}))
                for line in ("SET AR OK in=12000 out=44100", "SET squelch=0 max=0", f"SET ident_user={NAME}", self.tuned,
                             "SET agc=1 hang=0 thresh=-100 slope=6 decay=1000 manGain=50", "SET compression=0", "SET keepalive"):
                    await ws.send(line)
            if name == "wf_setup":
                for line in (f"SET ident_user={NAME}", "SET zoom=%d cf=%.3f" % self.view, "SET maxdb=0 mindb=-100", "SET wf_speed=3", "SET interp=13", "SET wf_comp=0", "SET keepalive"):
                    await ws.send(line)
            if name == "sample_rate" or name == "wf_setup":
                self.sockets[which] = ws
