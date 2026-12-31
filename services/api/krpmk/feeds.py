"""RSS and Atom, and turning the HTML inside them into plain text."""

import re
from html.parser import HTMLParser
from xml.etree.ElementTree import ParseError

from defusedxml import DefusedXmlException
from defusedxml.ElementTree import fromstring

from .models import parse_time


class _Text(HTMLParser):
    BLOCKS = {"p", "br", "li", "div", "h1", "h2", "h3", "h4", "tr", "ul", "ol"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1
        elif tag in self.BLOCKS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style"):
            self.skip = max(0, self.skip - 1)
        elif tag in self.BLOCKS:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def plain(html: str | None, limit: int = 4000) -> str:
    if not html:
        return ""
    parser = _Text()
    parser.feed(html[: limit * 10])
    parser.close()
    text = re.sub(r"[ \t\r\f\v\xa0]+", " ", "".join(parser.parts))
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{2,}", "\n\n", text).strip()
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


def web_link(value: str | None) -> str | None:
    """A link that is safe to show: never javascript: or a file."""
    value = (value or "").strip()
    return value if re.match(r"https?://", value, re.I) else None


def _name(element) -> str:
    return element.tag.rsplit("}", 1)[-1].lower()


def parse_feed(body: bytes) -> tuple[str, list[dict]]:
    """The feed's title and its entries. Raises ValueError when it isn't one."""
    try:
        root = fromstring(body.strip())
    except (ParseError, DefusedXmlException) as error:
        raise ValueError(f"This is not a feed that can be read: {type(error).__name__}") from error
    if _name(root) not in ("rss", "feed", "rdf"):
        raise ValueError("This is XML, but not an RSS or Atom feed")
    title = ""
    entries = []
    for element in root.iter():
        name = _name(element)
        if name == "title" and not title:
            title = plain("".join(element.itertext()), 200)
        if name not in ("item", "entry"):
            continue
        e: dict = {}
        for child in element:
            key = _name(child)
            text = "".join(child.itertext()).strip()
            if key == "title":
                e["title"] = plain(text, 400)
            elif key == "link":
                href = child.get("href") or text
                if href and (child.get("rel") in (None, "alternate")):
                    e.setdefault("url", web_link(href))
            elif key in ("description", "summary", "encoded", "content"):
                # The shorter description wins over the full article, which stays at its source.
                if key in ("description", "summary") or "summary" not in e:
                    e["summary"] = plain(text)
            elif key in ("guid", "id"):
                e["id"] = text
            elif key in ("pubdate", "published", "date"):
                e.setdefault("published", parse_time(text))
            elif key == "updated":
                e["updated"] = parse_time(text)
            elif key == "point":
                try:
                    e["lat"], e["lon"] = (float(v) for v in text.split()[:2])
                except ValueError:
                    pass
        if e.get("title") or e.get("url"):
            entries.append(e)
    return title, entries
