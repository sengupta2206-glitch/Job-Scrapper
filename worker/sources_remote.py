"""
sources_remote.py — remote-job feeds beyond LinkedIn.

These boards publish open JSON/RSS feeds, so they are not blocked from CI the
way LinkedIn is. Every source is wrapped: one failing feed never stops a run.
Each returns jobs in the same shape as search_jobs.py, plus `region_note`
(who the board says may apply), which the eligibility screen uses.
"""
from __future__ import annotations
import html
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

import requests

UA = {"User-Agent": "Mozilla/5.0 (compatible; job-scrapper/1.0; personal job search)"}
TIMEOUT = 25


def _clean(text) -> str:
    if not text:
        return ""
    text = re.sub(r"<[^>]+>", " ", str(text))
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def _iso(value) -> str:
    """Normalise assorted date formats to YYYY-MM-DD."""
    if value in (None, ""):
        return ""
    try:
        if isinstance(value, (int, float)):
            return datetime.fromtimestamp(float(value), tz=timezone.utc).date().isoformat()
        s = str(value)
        if s.isdigit():
            return datetime.fromtimestamp(int(s), tz=timezone.utc).date().isoformat()
        try:
            return datetime.fromisoformat(s.replace("Z", "+00:00")).date().isoformat()
        except ValueError:
            return parsedate_to_datetime(s).date().isoformat()
    except Exception:
        return str(value)[:10]


def matches(title: str, terms: list[str]) -> bool:
    """True when every word of at least one search term appears in the title."""
    t = (title or "").lower()
    for term in terms:
        words = [w for w in re.split(r"[^a-z0-9+#]+", term.lower()) if w]
        if words and all(w in t for w in words):
            return True
    return False


def _job(title, company, region, url, date, source, desc, job_type=None, salary=None):
    return {
        "title": _clean(title), "company": _clean(company),
        "location": _clean(region) or "Remote", "job_type": job_type,
        "date_posted": _iso(date), "is_remote": True, "url": url, "email": None,
        "source": source, "salary": salary,
        "description": _clean(desc)[:2000],
        "region_note": _clean(region),
    }


def remotive(terms):
    out = []
    for term in terms:
        r = requests.get("https://remotive.com/api/remote-jobs",
                         params={"search": term, "limit": 60}, headers=UA, timeout=TIMEOUT)
        for j in r.json().get("jobs", []):
            if matches(j.get("title"), terms):
                out.append(_job(j.get("title"), j.get("company_name"),
                                j.get("candidate_required_location"), j.get("url"),
                                j.get("publication_date"), "remotive", j.get("description"),
                                j.get("job_type"), j.get("salary") or None))
    return out


def remoteok(terms):
    r = requests.get("https://remoteok.com/api", headers=UA, timeout=TIMEOUT)
    out = []
    for j in r.json():
        if not isinstance(j, dict) or not j.get("position"):
            continue
        if matches(j.get("position"), terms):
            out.append(_job(j.get("position"), j.get("company"), j.get("location"),
                            j.get("url") or j.get("apply_url"), j.get("date") or j.get("epoch"),
                            "remoteok", j.get("description")))
    return out


def jobicy(terms):
    out = []
    for term in terms:
        r = requests.get("https://jobicy.com/api/v2/remote-jobs",
                         params={"count": 50, "tag": term}, headers=UA, timeout=TIMEOUT)
        for j in r.json().get("jobs", []):
            if matches(j.get("jobTitle"), terms):
                jt = j.get("jobType")
                out.append(_job(j.get("jobTitle"), j.get("companyName"), j.get("jobGeo"),
                                j.get("url"), j.get("pubDate"), "jobicy",
                                j.get("jobDescription") or j.get("jobExcerpt"),
                                ", ".join(jt) if isinstance(jt, list) else jt))
    return out


def himalayas(terms):
    out = []
    for page in range(4):
        r = requests.get("https://himalayas.app/jobs/api",
                         params={"limit": 20, "offset": page * 20}, headers=UA, timeout=TIMEOUT)
        jobs = r.json().get("jobs", [])
        if not jobs:
            break
        for j in jobs:
            if matches(j.get("title"), terms):
                locs = j.get("locationRestrictions") or []
                region = ", ".join(locs) if isinstance(locs, list) and locs else "Worldwide"
                out.append(_job(j.get("title"), j.get("companyName"), region,
                                j.get("applicationLink") or j.get("guid"), j.get("pubDate"),
                                "himalayas", j.get("description") or j.get("excerpt"),
                                j.get("employmentType")))
    return out


def arbeitnow(terms):
    out = []
    for page in (1, 2):
        r = requests.get("https://www.arbeitnow.com/api/job-board-api",
                         params={"page": page}, headers=UA, timeout=TIMEOUT)
        for j in r.json().get("data", []):
            if j.get("remote") and matches(j.get("title"), terms):
                out.append(_job(j.get("title"), j.get("company_name"), j.get("location"),
                                j.get("url"), j.get("created_at"), "arbeitnow",
                                j.get("description")))
    return out


def weworkremotely(terms):
    r = requests.get("https://weworkremotely.com/remote-jobs.rss", headers=UA, timeout=TIMEOUT)
    out = []
    for item in ET.fromstring(r.content).iter("item"):
        raw = item.findtext("title") or ""
        company, _, title = raw.partition(": ")
        if not title:
            title, company = raw, ""
        if matches(title, terms):
            out.append(_job(title, company, item.findtext("region"), item.findtext("link"),
                            item.findtext("pubDate"), "weworkremotely",
                            item.findtext("description")))
    return out


SOURCES = [remotive, remoteok, jobicy, himalayas, arbeitnow, weworkremotely]


def search_remote_boards(terms: list[str]) -> list[dict]:
    jobs = []
    for fn in SOURCES:
        try:
            got = [j for j in fn(terms) if j.get("url")]
            print(f"    {fn.__name__}: {len(got)} matching")
            jobs.extend(got)
        except Exception as e:
            print(f"    {fn.__name__}: failed ({type(e).__name__}: {str(e)[:80]})")
    return jobs
