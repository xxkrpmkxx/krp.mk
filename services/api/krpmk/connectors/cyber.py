"""Official warnings, exploited vulnerabilities and news about incidents."""

import json
import re

from ..feeds import parse_feed, web_link
from ..models import Record, parse_time
from .base import HOUR, Connector

CVE = re.compile(r"CVE-\d{4}-\d{4,}")


class _Advisories(Connector):
    area = "Cyber"
    type = "rss"
    country: str | None = None
    language = "en"
    interval = HOUR
    keep_days = 730

    def parse(self, bodies):
        out = []
        for body in bodies.values():
            for e in parse_feed(body)[1]:
                key = e.get("url") or e.get("id")
                if not key:
                    continue
                text = e.get("summary", "")
                out.append(Record(
                    id=f"{self.id}:{key}", kind="advisory", title=e.get("title") or key, summary=text, url=e.get("url"),
                    published=e.get("published") or e.get("updated"), event_time=None, status="reported", confidence="official",
                    data={"publisher": self.attribution, "publisher_country": self.country, "language": self.language,
                          "cves": sorted(set(CVE.findall(e.get("title", "") + " " + text)))},
                ))
        return out


class CisaAdvisories(_Advisories):
    id = "cisa"
    name = "CISA advisories"
    description = "Alerts and advisories from the US Cybersecurity and Infrastructure Security Agency."
    coverage = "Mostly products and threats relevant to the United States."
    homepage = "https://www.cisa.gov/news-events/cybersecurity-advisories"
    terms_url = "https://www.cisa.gov/privacy-policy"
    license = "US public domain"
    attribution = "CISA"
    country = "US"
    urls = {"feed": "https://www.cisa.gov/cybersecurity-advisories/all.xml"}


class CertSe(_Advisories):
    id = "cert-se"
    name = "CERT-SE"
    description = "Sweden's national CSIRT. In Swedish."
    coverage = "The latest posts only."
    homepage = "https://www.cert.se/"
    terms_url = "https://www.cert.se/om-cert-se/"
    license = "© CERT-SE; headline and summary shown with a link to the original"
    attribution = "CERT-SE"
    country = "SE"
    language = "sv"
    urls = {"feed": "https://www.cert.se/feed.rss"}


class CertEu(_Advisories):
    id = "cert-eu"
    name = "CERT-EU"
    description = "Security advisories from the CERT of the EU institutions."
    coverage = "The ten latest advisories."
    homepage = "https://cert.europa.eu/"
    terms_url = "https://cert.europa.eu/legal-notice"
    license = "Reuse with credit; see the legal notice"
    attribution = "CERT-EU"
    urls = {"feed": "https://cert.europa.eu/publications/security-advisories-rss"}


class CertFr(_Advisories):
    id = "cert-fr"
    name = "CERT-FR"
    description = "Alerts and notices from ANSSI, France's national cybersecurity agency. In French."
    coverage = "The latest posts only."
    homepage = "https://www.cert.ssi.gouv.fr/"
    terms_url = "https://www.cert.ssi.gouv.fr/mentions-legales/"
    license = "Licence Ouverte / Open Licence (Etalab)"
    attribution = "CERT-FR (ANSSI)"
    country = "FR"
    language = "fr"
    urls = {"feed": "https://www.cert.ssi.gouv.fr/feed/"}


class CisaKev(Connector):
    id = "kev"
    name = "CISA Known Exploited Vulnerabilities"
    area = "Cyber"
    description = "Vulnerabilities CISA has evidence of someone exploiting. A list of flaws, not of incidents."
    coverage = "Not every exploited flaw: only those with an assigned CVE, clear evidence and a fix."
    homepage = "https://www.cisa.gov/known-exploited-vulnerabilities-catalog"
    terms_url = "https://www.cisa.gov/sites/default/files/licenses/kev/license.txt"
    license = "CC0 1.0"
    attribution = "CISA KEV Catalog"
    urls = {"kev": "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"}
    interval = 6 * HOUR
    replace = True

    def parse(self, bodies):
        out = []
        for v in json.loads(bodies["kev"])["vulnerabilities"]:
            cve = v["cveID"]
            out.append(Record(
                id=f"cve:{cve}", kind="cve", title=f"{cve} · {v['vulnerabilityName']}", summary=v["shortDescription"],
                url=f"https://www.cve.org/CVERecord?id={cve}", published=parse_time(v["dateAdded"]), status="reported", confidence="official",
                data={"cves": [cve], "vendor": v["vendorProject"], "product": v["product"], "action": v["requiredAction"],
                      "due": v.get("dueDate"), "ransomware": v.get("knownRansomwareCampaignUse") == "Known", "cwes": v.get("cwes") or [],
                      "links": [u for u in map(web_link, re.findall(r"https?://[^\s;]+", v.get("notes") or "")) if u]},
            ))
        return out


class Gdelt(Connector):
    id = "gdelt"
    name = "GDELT news discovery"
    area = "Cyber"
    description = "Headlines about cyber incidents, found by GDELT in the world's news. Only the headline and the link are kept."
    coverage = "Unverified. A machine chose these by keyword, so some are off topic."
    homepage = "https://www.gdeltproject.org/"
    terms_url = "https://www.gdeltproject.org/about.html#termsofuse"
    license = "Open with credit; each article belongs to its publisher"
    attribution = "The GDELT Project"
    urls = {
        "news": "https://api.gdeltproject.org/api/v2/doc/doc?query=(ransomware%20OR%20cyberattack%20OR%20%22data%20breach%22)"
        "%20sourcelang:english&mode=artlist&format=json&maxrecords=100&timespan=3d&sort=datedesc"
    }
    interval = 2 * HOUR
    keep_days = 60

    def parse(self, bodies):
        try:
            articles = json.loads(bodies["news"], strict=False).get("articles", [])
        except ValueError as error:
            # Its rate limit answers 200 with a sentence instead of JSON.
            raise ValueError(bodies["news"][:160].decode(errors="replace").strip() or "Empty answer") from error
        out, seen = [], set()
        for a in articles:
            link, title = web_link(a.get("url")), " ".join((a.get("title") or "").split())
            title = re.sub(r" ([,.:;?!%’'])", r"\1", title)
            # The same agency story runs on many sites under one headline.
            if not link or not title or title.lower() in seen:
                continue
            seen.add(title.lower())
            when = parse_time(a.get("seendate"))
            out.append(Record(id=f"gdelt:{link}", kind="news", title=title, summary=f"Reported by {a.get('domain')}. Not verified here.", url=link,
                              published=when, status="reported", confidence="unverified",
                              data={"publisher": a.get("domain"), "publisher_country": a.get("sourcecountry")}))
        return out
