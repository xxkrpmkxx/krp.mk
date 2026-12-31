# Source register

Every address below is read without a key. Terms were looked up in December 2026; check them again before publishing a service.

## CelesTrak active satellites

Published orbital elements for active satellites. Positions are computed from these on your computer.

- **Covers:** Catalogued, unclassified objects only. Classified and lost satellites are missing.
- **Terms:** Public data; CelesTrak's usage policy applies ([source](https://celestrak.org/usage-policy.php))
- **Credit:** Orbital elements: CelesTrak, from US Space Force catalog data
- **Read every:** 8 h
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=json`

## CelesTrak categories

Which satellites CelesTrak files under stations, navigation, weather, science, amateur radio and so on.

- **Covers:** A satellite in no group is shown as uncategorised.
- **Terms:** Public data; CelesTrak's usage policy applies ([source](https://celestrak.org/usage-policy.php))
- **Credit:** Orbital elements: CelesTrak, from US Space Force catalog data
- **Read every:** 2 days
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=gnss&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=resource&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=science&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=geo&FORMAT=json`

## CelesTrak debris clouds

Tracked fragments from four well-known break-ups: Fengyun-1C, Cosmos 2251, Iridium 33 and Cosmos 1408.

- **Covers:** Only fragments large enough to track, roughly 10 cm and up.
- **Terms:** Public data; CelesTrak's usage policy applies ([source](https://celestrak.org/usage-policy.php))
- **Credit:** Orbital elements: CelesTrak, from US Space Force catalog data
- **Read every:** 24 h (off until you turn it on)
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=fengyun-1c-debris&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=cosmos-2251-debris&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=iridium-33-debris&FORMAT=json`
- `https://celestrak.org/NORAD/elements/gp.php?GROUP=cosmos-1408-debris&FORMAT=json`

## SatNOGS satellites

Community-kept facts: launch date, operator, country, website and status.

- **Covers:** Mostly satellites of interest to radio amateurs, not the whole catalog.
- **Terms:** CC BY-SA 4.0 ([source](https://docs.satnogs.org/projects/satnogs-db/en/latest/api.html))
- **Credit:** Satellite and transmitter data: SatNOGS DB contributors, Libre Space Foundation (CC BY-SA)
- **Read every:** 24 h
- `https://db.satnogs.org/api/satellites/?format=json`

## SatNOGS transmitters

Documented downlink frequencies and modes.

- **Covers:** A documented frequency does not mean the satellite is transmitting now.
- **Terms:** CC BY-SA 4.0 ([source](https://docs.satnogs.org/projects/satnogs-db/en/latest/api.html))
- **Credit:** Satellite and transmitter data: SatNOGS DB contributors, Libre Space Foundation (CC BY-SA)
- **Read every:** 24 h
- `https://db.satnogs.org/api/transmitters/?format=json`

## NOAA space weather

The planetary K index and the alerts, watches and warnings NOAA issues.

- **Covers:** The K index is a three-hour planetary average, not a local reading.
- **Terms:** US public domain ([source](https://www.weather.gov/disclaimer))
- **Credit:** NOAA Space Weather Prediction Center
- **Read every:** 30 min
- `https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json`
- `https://services.swpc.noaa.gov/products/alerts.json`

## USGS earthquakes

Earthquakes of magnitude 2.5 and up in the past week.

- **Covers:** Small earthquakes are only complete near dense networks, mainly in the United States.
- **Terms:** US public domain ([source](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits))
- **Credit:** U.S. Geological Survey
- **Read every:** 10 min
- `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson`

## USGS great earthquakes since 1900

Magnitude 7.5 and up, for looking back.

- **Covers:** Early magnitudes were reconstructed later from sparse records.
- **Terms:** US public domain ([source](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits))
- **Credit:** U.S. Geological Survey
- **Read every:** 30 days
- `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=7.5&starttime=1900-01-01&orderby=time`

## NASA EONET natural events

Open events: wildfires, volcanoes, severe storms, floods and sea ice.

- **Covers:** Curated from selected sources. Wildfires are mostly from the United States.
- **Terms:** US public domain; the linked sources keep their own terms ([source](https://eonet.gsfc.nasa.gov/docs/v3))
- **Credit:** NASA Earth Observatory Natural Event Tracker (EONET)
- **Read every:** 1 h
- `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires&limit=250`
- `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=300&category=volcanoes,severeStorms,seaLakeIce,floods,dustHaze,landslides,drought,snow,tempExtremes,waterColor`

## Radio Browser

Broadcast stations around the world with open streams. Playing one connects you straight to the broadcaster.

- **Covers:** Kept by volunteers. Only stations with a place on the map and a stream that worked at the last check.
- **Terms:** Public domain directory; each stream belongs to its broadcaster ([source](https://www.radio-browser.info/faq))
- **Credit:** Radio Browser community
- **Read every:** 2 days
- `https://de1.api.radio-browser.info/json/stations/search?has_geo_info=true&hidebroken=true&order=votes&reverse=true&limit=5000`

## CISA Known Exploited Vulnerabilities

Vulnerabilities CISA has evidence of someone exploiting. A list of flaws, not of incidents.

- **Covers:** Not every exploited flaw: only those with an assigned CVE, clear evidence and a fix.
- **Terms:** CC0 1.0 ([source](https://www.cisa.gov/sites/default/files/licenses/kev/license.txt))
- **Credit:** CISA KEV Catalog
- **Read every:** 6 h
- `https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json`

## CISA advisories

Alerts and advisories from the US Cybersecurity and Infrastructure Security Agency.

- **Covers:** Mostly products and threats relevant to the United States.
- **Terms:** US public domain ([source](https://www.cisa.gov/privacy-policy))
- **Credit:** CISA
- **Read every:** 1 h
- `https://www.cisa.gov/cybersecurity-advisories/all.xml`

## CERT-SE

Sweden's national CSIRT. In Swedish.

- **Covers:** The latest posts only.
- **Terms:** © CERT-SE; headline and summary shown with a link to the original ([source](https://www.cert.se/om-cert-se/))
- **Credit:** CERT-SE
- **Read every:** 1 h
- `https://www.cert.se/feed.rss`

## CERT-EU

Security advisories from the CERT of the EU institutions.

- **Covers:** The ten latest advisories.
- **Terms:** Reuse with credit; see the legal notice ([source](https://cert.europa.eu/legal-notice))
- **Credit:** CERT-EU
- **Read every:** 1 h
- `https://cert.europa.eu/publications/security-advisories-rss`

## CERT-FR

Alerts and notices from ANSSI, France's national cybersecurity agency. In French.

- **Covers:** The latest posts only.
- **Terms:** Licence Ouverte / Open Licence (Etalab) ([source](https://www.cert.ssi.gouv.fr/mentions-legales/))
- **Credit:** CERT-FR (ANSSI)
- **Read every:** 1 h
- `https://www.cert.ssi.gouv.fr/feed/`

## GDELT news discovery

Headlines about cyber incidents, found by GDELT in the world's news. Only the headline and the link are kept.

- **Covers:** Unverified. A machine chose these by keyword, so some are off topic.
- **Terms:** Open with credit; each article belongs to its publisher ([source](https://www.gdeltproject.org/about.html#termsofuse))
- **Credit:** The GDELT Project
- **Read every:** 2 h
- `https://api.gdeltproject.org/api/v2/doc/doc?query=(ransomware%20OR%20cyberattack%20OR%20%22data%20breach%22)%20sourcelang:english&mode=artlist&format=json&maxrecords=100&timespan=3d&sort=datedesc`

## KRP.MK reference archive

Historical incidents, notable signals and a frequency guide, each entry with links to what it is based on.

- **Covers:** A small hand-picked selection, not a complete history. Its absence of an event means nothing.
- **Terms:** CC BY 4.0
- **Credit:** KRP.MK contributors
- **Read every:** with the app

## Map and pictures

- Country shapes: Natural Earth, public domain.
- Satellite pictures and terrain: NASA GIBS, fetched only when that map style is chosen.
- Globe: CesiumJS, Apache 2.0, without Cesium Ion. Fonts: IBM Plex, OFL 1.1.

## Linked, not read

KiwiSDR's list of receivers is behind a check for people, so the app links to it.

## Places

Read only for towns somebody watches. One source at a time per service, with a pause between towns.

| Source | Where | How often | Notes |
|---|---|---|---|
| Swedish Police events | Sweden | 5 min | Open interface at polisen.se |
| data.police.uk | UK | Daily | Recorded crimes, a month or two late. Open Government Licence |
| Bing News RSS | Everywhere | 15 min | Headlines with links, for personal use in a reader |
| SVT local news RSS | Sweden | 15 min | Headlines with links |
| Flashback | Sweden | 15 min | Two thread lists. Titles and links only; no posts, no user names. Follows its robots.txt (five seconds between visits) |
| Bluesky, Mastodon | Everywhere | 5, 10 min | Public posts. Those marked as adult or as not for outsiders are left out |
| SMHI warnings | Sweden | 15 min | CC BY 4.0 |
| Swedish Radio traffic | Sweden | 5 min | |
| Reddit, X | Everywhere | 15, 30 min | Only with your own key. Neither lets programs read without one |
| Cameras: TfL, Digitraffic, data.gov.sg, data.gov.hk, Caltrans, OpenStreetMap | London, Finland, Singapore, Hong Kong, California, everywhere | List daily, pictures when looked at | |
| Cameras: Trafikverket, Windy | Sweden, everywhere | The same | Only with your own free key. Views from Windy come before road cameras |
| Trafikverket roads and trains | Sweden | Accidents every 4 min, trains while the page is in front | Same free key as the cameras. Roadworks are left out |
| [Open Waters AIS](https://openwaters.io/api/ais/) with AISHub and digitraffic.fi | Coasts | Every minute while the page is in front | Ships. Free for non-commercial use. Private boats are left out. Not stored. It asks for a contact, so it is sent the address of this project |
| Swedish public warnings (VMA), Swedish Radio | Sweden | Every minute or so | Those in force. Tests and cancelled ones are left out |
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) | Everywhere | 30 min | Heat seen by the VIIRS satellites near the town. Only with your own free key |
| adsb.lol, Open-Meteo | Everywhere | While the page is in front | Aircraft (ODbL) and weather (CC BY 4.0). Not stored |
| Open-Meteo geocoding (GeoNames) | Everywhere | When you search | Finds towns |

**Not used:** Google News, whose robots.txt says no. It is a link instead.

Posts and forum titles are deleted after 14 days, the rest after 90.

## EiBi shortwave schedule

- **Covers:** which station is planned on which shortwave frequency, and when. Changed twice a year.
- **Terms:** free to download, use, copy and distribute ([source](http://www.eibispace.de/dx/README.TXT))
- **Credit:** Shortwave schedule: EiBi, Eike Bierwirth
- **Read every:** 7 days
- `http://www.eibispace.de/dx/sked-b26.csv`, with the season in the name

## Scan

KiwiSDR receivers let other programs connect when their owner has left room. The app reads `/status` first and stays away if the owner allows none (`ext_api=0`) or if it is full. It uses one receiver at a time under the name `osint-observatory`, and leaves when you do.

## Zap and live listening

- **Receivers:** University of Twente WebSDR, and two KiwiSDRs, shown as their own pages in a frame when you ask for them. KiwiSDR owners ask for a name first, and the app leaves that to you.
- **Sounds:** Wikimedia Commons, each with its author and licence in `services/api/krpmk/data/zap.json`.
- **Video:** public live streams in YouTube's own player. Streams come and go, so check the list before a release.
- **Pictures:** NASA SDO, ESA/NASA SOHO and NOAA.
- **Satellite recordings:** SatNOGS Network, CC BY-SA 4.0, asked for when you want one and kept for an hour.

## What moves on the globe

Read only while the layer is on and somebody looks. Nothing here is stored.

| Layer | Source | Notes |
|---|---|---|
| Military aircraft | adsb.lol (ODbL) | Aircraft its volunteers have marked as military, and any sending an emergency code. Many military flights send nothing. An emergency code can be set by mistake |
| Ships | Open Waters AIS | Around the towns you watch |
| Trains | Trafikverket | Sweden, with your own free key |
| Fires | NASA FIRMS | Hot spots in the last 24 hours, gathered, strongest first; uncertain ones left out. Heat can also be industry, a gas flare or a volcano |
| Internet outages | [IODA](https://ioda.inetintel.cc.gatech.edu/), Georgia Tech | Countries where at least two kinds of measurement dropped in the last 24 hours. Says nothing about the cause |
| GPS trouble | Worked out here from adsb.lol | Share of aircraft that report a lost position, in squares, over six regions and the last 12 hours, only where enough aircraft were heard. It starts empty and fills while the layer is on. It can't say why, or from where |
