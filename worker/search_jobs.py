"""
search_jobs.py — gather candidate jobs for one profile from every source.

Strategy (wide net first, strict screening later in rank.py/run.py):
  * each keyword (comma-separated in the profile) is searched on its own
  * pass 1  home country, any work mode      -> LinkedIn, Indeed, Bayt, Glassdoor, Google
  * pass 2  worldwide remote                 -> LinkedIn
  * pass 3  remote in other countries where the candidate may legally work
  * pass 4  open remote-job feeds            -> Remotive, RemoteOK, Jobicy, Himalayas, ...
Returns normalised, de-duplicated job dicts. No scoring here.
"""
from __future__ import annotations
import math
import re
import time
from datetime import datetime, date

from jobspy import scrape_jobs

from sources_remote import search_remote_boards

FRESHNESS = {"1h": 1, "6h": 6, "24h": 24, "72h": 72, "1w": 168,
             "2w": 336, "30d": 720}
HOME_SITES = ["linkedin", "indeed", "bayt", "glassdoor", "google"]
PER_QUERY = 20
DEFAULT_HOME = "United Arab Emirates"


def terms_of(profile: dict) -> list[str]:
    parts = [p.strip() for p in re.split(r"[,;\n]+", profile.get("keywords") or "") if p.strip()]
    return parts or [profile.get("keywords") or ""]


def home_of(profile: dict) -> str:
    if profile.get("home_country"):
        return profile["home_country"]
    for loc in profile.get("locations") or []:
        if loc and loc.lower() != "remote":
            return loc
    return profile.get("country") or DEFAULT_HOME


def rights_of(profile: dict) -> list[str]:
    home = home_of(profile)
    rights = [c for c in (profile.get("work_rights") or []) if c]
    return rights if home in rights else [home] + rights


def _nn(v):
    """NaN -> None (pandas uses NaN for missing values)."""
    return None if isinstance(v, float) and math.isnan(v) else v


def _iso(v):
    v = _nn(v)
    if isinstance(v, (datetime, date)):
        return v.isoformat()[:10]
    return str(v)[:10] if v is not None else ""


def _salary(r):
    lo, hi, cur = _nn(r.get("min_amount")), _nn(r.get("max_amount")), _nn(r.get("currency")) or ""
    if lo or hi:
        return f"{cur} {lo or '?'}-{hi or '?'}".strip()
    return None


def _excluded(title, exclusions) -> bool:
    t = (title or "").lower()
    return any(x.lower() in t for x in exclusions or [])


def _key(job) -> str:
    """Same role posted on two boards should count once."""
    norm = lambda s: re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()
    return norm(job.get("title")) + "|" + norm(job.get("company"))


def _jobspy(term, location, sites, hours, remote, country=None) -> list[dict]:
    kwargs = dict(site_name=sites, search_term=term, location=location,
                  results_wanted=PER_QUERY, hours_old=hours,
                  linkedin_fetch_description=True, description_format="markdown",
                  verbose=0)
    if remote:
        kwargs["is_remote"] = True
    if country and "indeed" in sites or country and "glassdoor" in sites:
        kwargs["country_indeed"] = country
    if "google" in sites:
        kwargs["google_search_term"] = f"{term} jobs in {location}"
    try:
        df = scrape_jobs(**kwargs)
    except Exception as e:
        print(f"    [warn] {term} @ {location}: {str(e)[:100]}; retrying LinkedIn only")
        try:
            kwargs["site_name"] = ["linkedin"]
            kwargs.pop("country_indeed", None)
            kwargs.pop("google_search_term", None)
            df = scrape_jobs(**kwargs)
        except Exception as e2:
            print(f"    [warn] retry failed: {str(e2)[:100]}")
            return []
    if df is None or len(df) == 0:
        return []
    out = []
    for _, r in df.iterrows():
        url = _nn(r.get("job_url"))
        if not url:
            continue
        desc = _nn(r.get("description")) or ""
        remote_flag = _nn(r.get("is_remote"))
        out.append({
            "title": _nn(r.get("title")), "company": _nn(r.get("company")),
            "location": _nn(r.get("location")), "job_type": _nn(r.get("job_type")),
            "date_posted": _iso(r.get("date_posted")),
            "is_remote": bool(remote_flag) if remote_flag is not None else None,
            "url": url, "email": _nn(r.get("emails")), "source": _nn(r.get("site")),
            "salary": _salary(r),
            "description": desc[:3000] if isinstance(desc, str) else "",
            "region_note": "",
        })
    return out


def search(profile: dict) -> list[dict]:
    terms = terms_of(profile)
    home = home_of(profile)
    rights = rights_of(profile)
    fresh = profile.get("freshness", "30d")
    hours = FRESHNESS.get(fresh, int(fresh) if str(fresh).isdigit() else 720)
    remote_only = bool(profile.get("remote"))

    found: list[dict] = []
    for term in terms:
        got = _jobspy(term, home, HOME_SITES, hours, remote_only, country=home)
        print(f"    '{term}' in {home}: {len(got)}")
        found += got
        time.sleep(2)
        got = _jobspy(term, "Worldwide", ["linkedin"], hours, True)
        print(f"    '{term}' remote worldwide: {len(got)}")
        found += got
        time.sleep(2)
        for c in rights:
            if c != home:
                got = _jobspy(term, c, ["linkedin", "indeed"], hours, True, country=c)
                print(f"    '{term}' remote in {c}: {len(got)}")
                found += got
                time.sleep(2)

    print("  open remote-job feeds:")
    found += search_remote_boards(terms)

    seen_url, seen_key, jobs = set(), set(), []
    for j in found:
        if not j.get("title") or j["url"] in seen_url:
            continue
        k = _key(j)
        if k in seen_key or _excluded(j["title"], profile.get("exclusions")):
            continue
        seen_url.add(j["url"])
        seen_key.add(k)
        jobs.append(j)
    return jobs
