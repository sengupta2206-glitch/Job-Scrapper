"""
search_jobs.py — JobSpy wrapper for one profile.

Returns a list of normalized job dicts: newest-first, deduped, exclusions
applied, capped at the profile's limit. No ranking here (see rank.py).
"""
from __future__ import annotations
from datetime import datetime, date

from jobspy import scrape_jobs

# Worldwide/remote-friendly boards vs the full set (Indeed needs a country).
WORLDWIDE_SITES = ["linkedin", "google", "zip_recruiter"]
ALL_SITES = ["linkedin", "indeed", "google", "glassdoor", "zip_recruiter"]
FRESHNESS = {"1h": 1, "6h": 6, "24h": 24, "72h": 72, "1w": 168,
             "2w": 336, "30d": 720}


def _iso(v):
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    return str(v) if v is not None else ""


def _excluded(title: str, exclusions: list[str]) -> bool:
    t = (title or "").lower()
    return any(x.lower() in t for x in exclusions)


def search(profile: dict) -> list[dict]:
    """profile keys: keywords, exclusions, locations, remote, job_type,
    posted_within_days (hours key like '1w' or int hours), limit, sites, country."""
    worldwide = not profile.get("locations")
    sites = profile.get("sites") or (WORLDWIDE_SITES if worldwide else ALL_SITES)
    fresh = profile.get("freshness", "1w")
    hours = FRESHNESS.get(fresh, int(fresh) if str(fresh).isdigit() else 168)
    limit = int(profile.get("limit", 50))
    locations = profile.get("locations") or [None]   # None => worldwide/remote

    rows, seen = [], set()
    for loc in locations:
        kwargs = dict(
            site_name=sites,
            search_term=profile["keywords"],
            results_wanted=max(limit, 25),
            hours_old=hours,
            linkedin_fetch_description=True,
            description_format="markdown",
            verbose=0,
        )
        if loc:
            kwargs["location"] = loc
            if profile.get("country") and "indeed" in sites:
                kwargs["country_indeed"] = profile["country"]
        else:
            kwargs["location"] = "Remote"
        if profile.get("remote"):
            kwargs["is_remote"] = True
        if profile.get("job_type"):
            kwargs["job_type"] = profile["job_type"]

        try:
            df = scrape_jobs(**kwargs)
        except Exception as e:
            print(f"[warn] search failed for location={loc}: {e}")
            try:
                kwargs["site_name"] = ["linkedin", "google"]
                kwargs.pop("country_indeed", None)
                df = scrape_jobs(**kwargs)
            except Exception as e2:
                print(f"[warn] fallback also failed: {e2}")
                continue

        if df is None or len(df) == 0:
            continue
        for c in ["title", "company", "location", "job_type", "date_posted",
                  "is_remote", "job_url", "emails", "site", "min_amount",
                  "max_amount", "currency", "description"]:
            if c not in df.columns:
                df[c] = None
        for _, r in df.iterrows():
            url = r.get("job_url")
            if not url or url in seen:
                continue
            if _excluded(r.get("title"), profile.get("exclusions", [])):
                continue
            seen.add(url)
            desc = r.get("description") or ""
            rows.append({
                "title": r.get("title"),
                "company": r.get("company"),
                "location": r.get("location"),
                "job_type": r.get("job_type"),
                "date_posted": _iso(r.get("date_posted")),
                "is_remote": bool(r.get("is_remote")) if r.get("is_remote") is not None else None,
                "url": url,
                "email": r.get("emails") or None,
                "source": r.get("site"),
                "salary": _salary(r),
                "description": desc[:2000] if isinstance(desc, str) else "",
            })

    rows.sort(key=lambda j: j["date_posted"], reverse=True)   # newest first
    return rows[:limit]


def _salary(r):
    lo, hi, cur = r.get("min_amount"), r.get("max_amount"), r.get("currency") or ""
    if lo or hi:
        return f"{cur} {lo or '?'}–{hi or '?'}".strip()
    return None
