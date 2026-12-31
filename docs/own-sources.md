# Add your own source

1. Open **Sources** and press **Add source**.
2. Choose what it is: a feed (RSS or Atom), JSON, GeoJSON or CSV.
3. Give an address, or choose a file.
4. Press **Test and preview**. Nothing is stored yet.
5. If a column has an unusual name, say which one is the title, the time, the latitude and so on.
6. Press **Add source**.

Your records appear under *Yours* in the feed, and on the map if they have a place.

**JSON:** if the list isn't at the top, say where it is with dots: `data.items`. The same goes for fields: `properties.name`.

**CSV** needs a first row with names. Commas, semicolons and tabs all work.

```csv
title,date,latitude,longitude,url
DEMO antenna,2026-12-01,59.33,18.07,https://example.org
```

**Keys** go under *Sign-in and network*, as a header such as `Authorization`. They are kept in a file only you can read.

**Your own network:** an address at home (`192.168…`, `localhost`) is refused until you allow it for that source.

**Privacy:** sources you add are private unless you say otherwise, and private records are left out of exports.

**Limits:** 5 000 records for each source, files up to 20 MB, and a reading every five minutes at most. Check that the publisher allows it.
