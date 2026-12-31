"""The scanner: the schedule, the owner's rules, and a whole session against a made-up receiver."""

import asyncio
import contextlib
import json
import struct
import threading
import time
from concurrent.futures import CancelledError
from datetime import UTC, datetime

import pytest
import websockets
from starlette.websockets import WebSocketDisconnect

from krpmk import receiver
from krpmk.connectors.radio import Eibi, on_air, on_day, rows, season
from krpmk.receiver import ReceiverError, place, room, tuning, window

HEAD = "kHz:75;Time(UTC):93;Days:59;ITU:49;Station:201;Lng:49;Target:62;Remarks:135;P:35;Start:60;Stop:60;\n"
DEMO = (HEAD + "6070;0000-2400;;D;DEMO always;D;Eu;r;1;;\n6070;2200-0200;Mo;D;DEMO night;E;Eu;r;1;;\n6070;0000-2400;irr;D;DEMO sometimes;E;Eu;r;1;;\n6075;0000-2400;;D;DEMO gone;E;Eu;r;8;;\nnonsense\n9999;0000-2400;;XYZ;DEMO far;??;As;r;1;;\n").encode("latin-1")


@pytest.mark.parametrize("day, name", [((2026, 12, 30), "b26"), ((2027, 1, 5), "b26"), ((2027, 3, 27), "b26"), ((2027, 3, 29), "a27"), ((2026, 10, 24), "a26"), ((2026, 10, 26), "b26")])
def test_season(day, name):
    assert season(datetime(*day, 12, tzinfo=UTC)) == name


def test_days():
    monday = datetime(2026, 12, 28, tzinfo=UTC)
    assert [on_day(r, monday) for r in ("", "1", "67", "Mo-Fr", "Sa-Mo", "TuWe", "28Dec", "irr", "Last7")] == [True, True, False, True, True, False, True, None, None]


def test_who_is_on_now():
    r = rows(DEMO)
    names = lambda *t: [x["station"] for x in on_air(r, 6000, 6100, datetime(*t, tzinfo=UTC))]
    assert names(2026, 12, 28, 23) == ["DEMO always", "DEMO night", "DEMO sometimes"]
    assert "DEMO night" in names(2026, 12, 29, 1)  # still Monday's broadcast
    assert "DEMO night" not in names(2026, 12, 28, 1)
    assert [x["sure"] for x in on_air(r, 6000, 6100, datetime(2026, 12, 30, 12, tzinfo=UTC))] == [True, False]
    assert on_air(r, 9999, 9999, datetime.now(UTC))[0]["country"] == "XYZ"
    with pytest.raises(ValueError):
        Eibi().parse({"schedule": b"<html>moved</html>"})


def test_the_schedule_through_the_api(client):
    client.db.set_raw("eibi", "schedule", DEMO)
    assert client.get("/api/on-air", params={"low": 6069, "high": 6071}).json()[0] | {} == {"khz": 6070, "station": "DEMO always", "language": "German", "country": "Germany", "target": "Eu", "until": None, "sure": True}


def test_windows_show_the_whole_band():
    for low, high in ((5850, 6250), (526, 1607), (28000, 29900), (0, 30000), (8815, 9040)):
        zoom, middle = window(low, high)
        half = 30000 / 2**zoom / 2
        assert middle - half <= low and middle + half >= high
    assert tuning(4_625_000, "usb") == "SET mod=usb low_cut=300 high_cut=2700 freq=4625.000"


@pytest.mark.parametrize("status, says", [("users=1\nusers_max=8\next_api=0", "doesn't let"), ("users=8\nusers_max=8\next_api=3", "taken"), ("offline=yes\nusers=0\nusers_max=8", "off"), ("<html>", "KiwiSDR")])
def test_the_owners_rules(status, says):
    with pytest.raises(ReceiverError, match=says):
        room(status)


def test_addresses():
    assert place("http://example.org:8073/x") == ("example.org", 8073, False)
    assert place("http://192.168.1.5:8073")[2] and place("http://kiwi.local:8073")[2]
    for bad in ("file:///etc/passwd", "ftp://example.org", "http://a:b@example.org"):
        with pytest.raises(ReceiverError):
            place(bad)


@pytest.mark.parametrize("headers", [{"origin": "https://evil.example"}, {}, {"origin": "http://testserver", "host": "evil.example"}])
def test_no_other_page_may_use_the_scanner(client, headers):
    with pytest.raises(WebSocketDisconnect) as e, client.websocket_connect("/api/scanner", headers=headers):
        pass
    assert e.value.code == 4403


@pytest.fixture
def kiwi():
    """Speaks enough of the receiver's language for one visit."""
    heard, ready, stop, port = [], threading.Event(), None, []

    def http(connection, request):
        if request.path == "/status":
            return connection.respond(200, "name=DEMO receiver\nusers=0\nusers_max=8\next_api=2\n")

    async def talk(ws):
        kind = "WF" if ws.request.path.endswith("W/F") else "SND"
        await ws.send(b"MSG badp=0")
        await ws.send(b"MSG wf_setup" if kind == "WF" else b"MSG sample_rate=12000.5")
        try:
            async for m in ws:  # ends when the visitor leaves
                heard.append((kind, m))
                if m == "SET keepalive" or m.startswith(("SET mod", "SET zoom")):
                    await ws.send(b"W/F\0" + struct.pack("<III", 1000, 6, 1) + bytes([150] * 1024) if kind == "WF" else b"SND\0" + struct.pack("<I", 1) + struct.pack(">H", 570) + struct.pack(">4h", 1, -2, 300, 4))
        except websockets.ConnectionClosed:
            pass
        finally:
            heard.append((kind, "left"))

    async def serve():
        nonlocal stop
        stop = asyncio.Event()
        async with websockets.serve(talk, "127.0.0.1", 0, process_request=http) as s:
            port.append(s.sockets[0].getsockname()[1])
            ready.set()
            await stop.wait()
    loop = asyncio.new_event_loop()
    t = threading.Thread(target=lambda: loop.run_until_complete(serve()))
    t.start()
    ready.wait(5)
    yield port[0], heard
    loop.call_soon_threadsafe(stop.set)
    t.join(5)


def test_a_whole_visit(client, kiwi):
    port, heard = kiwi
    # The test client cancels the server the moment it leaves, which a browser doesn't.
    with contextlib.suppress(CancelledError), client.websocket_connect("/api/scanner", headers={"origin": "http://testserver"}) as ws:
        ws.send_json({"address": f"http://127.0.0.1:{port}"})
        assert json.loads(ws.receive_text()) == {"type": "connected", "name": "DEMO receiver"}
        sound = line = None
        for _ in range(12):
            m = ws.receive()
            data = m.get("bytes")
            if data and data[:1] == b"A":
                sound = data
            if data and data[:1] == b"W":
                line = data
            if sound and line:
                break
        assert struct.unpack("<f4h", sound[4:])[1:] == (1, -2, 300, 4) and struct.unpack("<f", sound[4:8])[0] == pytest.approx(-70)
        assert struct.unpack("<ff", line[4:12])[1] == 30000 / 64 and len(line) == 12 + 1024
        ws.send_json({"hz": 6_070_000, "mode": "am"})
        ws.send_json({"hz": 6_070_000, "mode": "am;SET x"})  # not a mode, so nothing is passed on
        for _ in range(20):
            ws.receive()
            if any("freq=6070.000" in m for _, m in heard):
                break
        ws.close()
        until = time.monotonic() + 5
        while time.monotonic() < until and not {("SND", "left"), ("WF", "left")} <= set(heard):
            time.sleep(0.02)
    assert {("SND", "left"), ("WF", "left")} <= set(heard)  # both places are free again
    assert ("SND", "SET mod=am low_cut=-4500 high_cut=4500 freq=6070.000") in heard
    assert ("SND", f"SET ident_user={receiver.NAME}") in heard and not any(";" in m for _, m in heard)


def test_a_receiver_that_is_not_there(client):
    with client.websocket_connect("/api/scanner", headers={"origin": "http://testserver"}) as ws:
        ws.send_json({"address": "http://127.0.0.1:1"})
        assert "doesn't answer" in json.loads(ws.receive_text())["message"]
