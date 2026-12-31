"""Fetching from the outside world, carefully.

Every connection is checked where it is made, after the name is resolved, so
neither a redirect nor a name that changes its answer can reach this machine
or the local network. A source the person marks as their own may.
"""

import asyncio
import ipaddress
import socket
import ssl
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from datetime import UTC, datetime
from urllib.parse import urlsplit

import httpcore
import httpx

from .config import USER_AGENT


class FetchError(Exception):
    def __init__(self, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.retry_after = retry_after


class NotUpdated(Exception):
    """The source says there is nothing newer yet."""


def is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address)
    if isinstance(ip, ipaddress.IPv6Address):
        # A private IPv4 address can be written inside an IPv6 one.
        inner = ip.ipv4_mapped or ip.sixtofour or (ip.teredo[1] if ip.teredo else None)
        if inner is None and ip in ipaddress.ip_network("64:ff9b::/96"):
            inner = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if inner is not None:
            return is_public(str(inner))
    return ip.is_global and not ip.is_multicast


class GuardedBackend(httpcore.AsyncNetworkBackend):
    """Resolves a name once, checks the addresses, and connects to one of those."""

    def __init__(self, allow_private: bool = False, resolve=None):
        from httpcore._backends.auto import AutoBackend

        self._backend = AutoBackend()
        self._allow_private = allow_private
        self._resolve = resolve or self._lookup

    @staticmethod
    async def _lookup(host: str, port: int) -> list[str]:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
        return list(dict.fromkeys(i[4][0] for i in infos))

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        try:
            addresses = await self._resolve(host, port)
        except OSError as error:
            raise httpcore.ConnectError(f"{host} could not be found") from error
        if not self._allow_private and not all(is_public(a) for a in addresses):
            raise httpcore.ConnectError(f"{host} is on a private network")
        problem = None
        for address in addresses:
            try:
                return await self._backend.connect_tcp(address, port, timeout, local_address, socket_options)
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as error:
                problem = error
        raise problem or httpcore.ConnectError(f"{host} has no address")

    async def connect_unix_socket(self, *args, **kwargs):
        raise httpcore.ConnectError("Not allowed")

    async def sleep(self, seconds):
        await self._backend.sleep(seconds)


def client(allow_private: bool = False) -> httpx.AsyncClient:
    transport = httpx.AsyncHTTPTransport()
    transport._pool = httpcore.AsyncConnectionPool(
        ssl_context=ssl.create_default_context(), network_backend=GuardedBackend(allow_private), max_connections=8
    )
    return httpx.AsyncClient(
        transport=transport, trust_env=False, follow_redirects=True, max_redirects=4,
        timeout=httpx.Timeout(60, connect=15), headers={"User-Agent": USER_AGENT},
    )


def check_url(url: str) -> str:
    parts = urlsplit(url.strip())
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise FetchError("The address must start with http:// or https://")
    if parts.username or parts.password:
        raise FetchError("Put the sign-in in the authentication field, not in the address")
    return url.strip()


@dataclass
class Response:
    body: bytes
    validators: dict


def _retry_after(value: str | None) -> float | None:
    if not value:
        return None
    if value.isdigit():
        return min(float(value), 86400)
    try:
        return max(0, min((parsedate_to_datetime(value) - datetime.now(UTC)).total_seconds(), 86400))
    except (ValueError, TypeError):
        return None


async def fetch(http: httpx.AsyncClient, url: str, *, validators: dict | None = None, max_bytes: int = 20_000_000,
                headers: dict | None = None) -> Response | None:
    """The body, or None when the source says it hasn't changed."""
    check_url(url)
    send = dict(headers or {})
    if validators:
        if validators.get("etag"):
            send["If-None-Match"] = validators["etag"]
        if validators.get("modified"):
            send["If-Modified-Since"] = validators["modified"]
    try:
        # A header with a key in it must not follow a redirect to another host.
        async with asyncio.timeout(120), http.stream("GET", url, headers=send, follow_redirects=not headers) as r:
            if r.status_code == 304:
                return None
            body = bytearray()
            async for chunk in r.aiter_bytes():
                body += chunk
                if len(body) > max_bytes:
                    raise FetchError(f"The answer is larger than {max_bytes // 1_000_000} MB")
            if r.status_code == 403 and b"has not updated since" in body[:2000]:
                raise NotUpdated
            if r.status_code >= 300:
                raise FetchError(f"The source answered {r.status_code}", _retry_after(r.headers.get("retry-after")))
            return Response(bytes(body), {"etag": r.headers.get("etag"), "modified": r.headers.get("last-modified")})
    except TimeoutError as error:
        raise FetchError("The source took too long to answer") from error
    except httpx.TimeoutException as error:
        raise FetchError("The source took too long to answer") from error
    except (httpx.HTTPError, httpx.InvalidURL, ssl.SSLError) as error:
        raise FetchError(f"Could not reach the source: {error or type(error).__name__}") from error
