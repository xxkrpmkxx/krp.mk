# Data model

Everything shown is an **entity**.

| Field | Meaning |
| --- | --- |
| `id` | Stable, such as `sat:25544`, `cve:CVE-2021-44228`, `quake:…` |
| `kind` | `satellite`, `quake`, `natural`, `spaceweather`, `station`, `cve`, `advisory`, `news`, `incident`, `signal`, `band`, `item` |
| `source` | Which connector it came from |
| `title`, `summary`, `url` | Plain text, and the original |
| `lat`, `lon`, `precision` | Where, and how exact. A country's middle is never presented as an address |
| `country` | ISO code |
| `event_time` | When it happened |
| `published` | When the source said so |
| `fetched`, `updated` | When it was read here, and when it last changed |
| `status` | `observed`, `calculated`, `reported`, `documented`, `historical`, `demo` … |
| `confidence` | The source's own word, if it gives one |
| `classification` | `public` or `private` |
| `data` | What is particular to the kind |

A date without a time stays a date. All times are UTC. Unknown is `null`.

**Other tables:** `revision` (earlier wording of advisories, flaws and incidents), `raw` (satellite downloads as they came, combined afterwards), `source` and `sync_log` (health), `collection` and `collection_item` (what you saved, with notes), `search` (full text).

NORAD numbers are ordinary integers throughout, so numbers of six digits and more work.
