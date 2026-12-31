"""The shared record every connector produces.

An unknown date, place or country is None. Nothing here is ever guessed.
"""

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime

# How a fact came to be known, shown as a label on everything in the interface.
STATUSES = {
    "observed": "Measured by instruments",
    "calculated": "Computed from published data",
    "reported": "Stated by a third party",
    "documented": "Reference material",
    "historical": "Reconstructed from past sources",
    "demo": "Synthetic example",
}


@dataclass
class Record:
    id: str
    kind: str
    title: str
    source: str = ""
    summary: str = ""
    url: str | None = None
    lat: float | None = None
    lon: float | None = None
    # exact, approximate or country: how precisely the place is known.
    precision: str | None = None
    country: str | None = None
    event_time: str | None = None
    published: str | None = None
    status: str = "reported"
    confidence: str | None = None
    classification: str = "public"
    data: dict = field(default_factory=dict)

    def dict(self) -> dict:
        return asdict(self)


def now() -> str:
    return iso(datetime.now(UTC))


def iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


# Feeds write these abbreviations, which the standard parser reads as UTC.
_ZONES = {"CET": "+0100", "CEST": "+0200", "BST": "+0100", "EEST": "+0300", "EET": "+0200"}


def parse_time(value) -> str | None:
    """Any date a source writes, as UTC, or None when it can't be read.

    A date without a time stays a date: midnight would be a made-up precision.
    """
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        # Seconds or milliseconds since 1970.
        seconds = value / 1000 if abs(value) > 1e11 else value
        try:
            return iso(datetime.fromtimestamp(seconds, UTC))
        except (OverflowError, OSError, ValueError):
            return None
    text = str(value).strip()
    if len(text) == 10:
        try:
            return datetime.strptime(text, "%Y-%m-%d").strftime("%Y-%m-%d")
        except ValueError:
            pass
    if len(text) == 16 and text[8] == "T" and text.endswith("Z") and text[:8].isdigit():
        return iso(datetime.strptime(text, "%Y%m%dT%H%M%SZ"))
    try:
        return iso(datetime.fromisoformat(text))
    except ValueError:
        pass
    for name, offset in _ZONES.items():
        if text.endswith(" " + name):
            text = text[: -len(name)] + offset
    try:
        return iso(parsedate_to_datetime(text))
    except (ValueError, TypeError, IndexError):
        return None
