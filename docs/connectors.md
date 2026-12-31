# Write a connector

A connector says what the source is and turns its bytes into records. It never fetches anything itself.

```python
from ..models import Record, parse_time
from .base import HOUR, Connector

class Volcanoes(Connector):
    id = "volcanoes"
    name = "Example volcano list"
    area = "Earth"
    description = "What it is, in a sentence."
    coverage = "What it leaves out."
    homepage = "https://example.org"
    terms_url = "https://example.org/terms"
    license = "CC BY 4.0"
    attribution = "Example Observatory"
    urls = {"list": "https://example.org/volcanoes.json"}
    interval = 6 * HOUR

    def parse(self, bodies):
        return [
            Record(id=f"volcano:{v['id']}", kind="natural", title=v["name"], url=v["link"],
                   lat=v["lat"], lon=v["lon"], precision="exact",
                   event_time=parse_time(v.get("since")), status="reported")
            for v in json.loads(bodies["list"])
        ]
```

1. Add it to `BUILTIN` in `connectors/__init__.py`.
2. Add a small invented answer to `tests/fixtures/make.py`, marked DEMO, and a test.
3. Add it to [sources.md](sources.md).

Leave out what you don't know rather than guess. Raise `ValueError` with a readable message when the answer has the wrong shape: it is shown under *Sources*, and older records stay.
