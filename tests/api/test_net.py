"""Fetching: what it must refuse, and how it behaves when a source has a bad day."""

import asyncio
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpcore
import pytest

from krpmk import net


@pytest.mark.parametrize("address, public", [
    ("127.0.0.1", False), ("10.1.2.3", False), ("192.168.1.1", False), ("169.254.169.254", False), ("100.64.0.1", False), ("0.0.0.0", False), ("224.0.0.1", False), ("::1", False), ("fe80::1", False), ("fd00::1", False),
    ("::ffff:127.0.0.1", False), ("64:ff9b::7f00:1", False), ("2002:7f00:1::", False), ("1.1.1.1", True), ("2606:4700:4700::1111", True),
])
def test_private_addresses(address, public):
    assert net.is_public(address) is public


def test_a_name_that_points_inward_is_refused():
    async def go():
        async def resolve(host, port):
            return ["1.1.1.1", "127.0.0.1"]
        await net.GuardedBackend(resolve=resolve).connect_tcp("example.org", 80, timeout=1)
    with pytest.raises(httpcore.ConnectError, match="private network"):
        asyncio.run(go())


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://example.org", "https://user:pw@example.org/", "nonsense", "http://"])
def test_odd_addresses(url):
    with pytest.raises(net.FetchError):
        net.check_url(url)


@pytest.fixture
def server():
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            seen.append(dict(self.headers))
            if self.path == "/same" and self.headers.get("If-None-Match") == '"v1"':
                self.send_response(304)
                return self.end_headers()
            code, headers, body = {
                "/same": (200, {"ETag": '"v1"'}, b"hello"), "/busy": (429, {"Retry-After": "120"}, b""), "/away": (302, {"Location": f"http://localhost:{self.server.server_port}/same"}, b""),
                "/big": (200, {}, b"x" * 5000), "/celestrak": (403, {}, b"GP data has not updated since your last successful download"),
            }.get(self.path, (500, {}, b""))
            self.send_response(code)
            for k, v in headers.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    s = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    s.seen = seen
    yield s
    s.shutdown()


def fetch(server, path, private=True, **options):
    async def go():
        async with net.client(private) as http:
            return await net.fetch(http, f"http://127.0.0.1:{server.server_port}{path}", **options)
    return asyncio.run(go())


def test_this_computer_only_when_asked_for(server):
    with pytest.raises(net.FetchError, match="private network"):
        fetch(server, "/same", private=False)
    assert not server.seen


def test_unchanged_is_not_downloaded_again(server):
    first = fetch(server, "/same")
    assert first.body == b"hello"
    assert fetch(server, "/same", validators=first.validators) is None


def test_limits_and_refusals(server):
    with pytest.raises(net.FetchError, match="larger"):
        fetch(server, "/big", max_bytes=1000)
    with pytest.raises(net.FetchError) as e:
        fetch(server, "/busy")
    assert e.value.retry_after == 120
    with pytest.raises(net.NotUpdated):
        fetch(server, "/celestrak")


def test_a_key_does_not_follow_a_redirect(server):
    with pytest.raises(net.FetchError, match="302"):
        fetch(server, "/away", headers={"Authorization": "secret"})
    assert len(server.seen) == 1
    assert fetch(server, "/away").body == b"hello"
