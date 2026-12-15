"""
run.py — orchestrator. For every profile in profiles/:

  1. gather   candidate jobs from all sources            (search_jobs.py)
  2. merge    with what earlier runs already found       (boards block CI IPs,
              so each run only sees a slice; runs accumulate)
  3. screen   cheap rules first: nationals-only wording, excluded countries
  4. assess   Gemini scores fit + eligibility            (rank.py)
  5. decide   apply the profile's hard rules:
                - home country: any work mode
                - anywhere else: remote only, and open to this candidate
                - excluded countries: never
  6. keep     the best `limit` jobs; remember rejected ones so they are not
              re-checked (and so the app can show why they were filtered out)

Run locally:   python worker/run.py
In CI:         invoked by .github/workflows/daily.yml
"""
from __future__ import annotations
import glob
import json
import math
import os
import re
from datetime import datetime, timezone, date, timedelta

from search_jobs import search, home_of, rights_of, _key, _excluded
import rank
from rank import read_resume, assess, nationals_phrase, ats_score, extract_keywords

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROFILES_DIR = os.path.join(ROOT, "profiles")
RESUMES_DIR = os.path.join(ROOT, "resumes")
RESULTS_DIR = os.path.join(ROOT, "data", "results")

MAX_ASSESS_PER_RUN = 96     # Gemini free tier: keep each run modest
KEEP_PENDING = 60           # unscored jobs carried to the next run
REJECT_MEMORY = 500         # rejected jobs remembered so they are not re-checked
MAX_AGE_DAYS = 45
UNCLEAR_PENALTY = 8         # ranking penalty when eligibility is not stated
MIN_FIT = 50                # below this a job is a weak match and is dropped

ALIASES = {
    "united arab emirates": ["united arab emirates", "uae", "u.a.e", "dubai", "abu dhabi",
                             "sharjah", "ajman", "ras al khaimah", "fujairah", "al ain"],
    "india": ["india", "bengaluru", "bangalore", "mumbai", "delhi", "gurugram", "gurgaon",
              "hyderabad", "pune", "chennai", "noida", "kolkata", "ahmedabad"],
    "united states": ["united states", "usa", "u.s.a", "u.s."],
    "united kingdom": ["united kingdom", "uk", "u.k.", "england", "london"],
}


def sanitize(obj):
    """NaN/Inf are valid in Python but illegal in JSON — convert to None."""
    if isinstance(obj, float):
        return None if (math.isnan(obj) or math.isinf(obj)) else obj
    if isinstance(obj, dict):
        return {k: sanitize(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [sanitize(v) for v in obj]
    return obj


def in_country(text: str, country: str) -> bool:
    """Whole-word match, so 'India' never matches 'Indiana'."""
    if not text or not country:
        return False
    names = ALIASES.get(country.strip().lower(), [country.strip().lower()])
    t = text.lower()
    return any(re.search(r"(?<![a-z])" + re.escape(n) + r"(?![a-z])", t) for n in names)


def too_old(job: dict) -> bool:
    try:
        d = date.fromisoformat(str(job.get("date_posted") or "")[:10])
        return d < date.today() - timedelta(days=MAX_AGE_DAYS)
    except ValueError:
        return False


def prefilter(job: dict, excluded: list[str]) -> str:
    """Cheap rejections that need no LLM. Returns a reason, or ''."""
    phrase = nationals_phrase(job)
    if phrase:
        return f'Restricted to nationals/citizens ("{phrase}")'
    for c in excluded:
        if in_country(job.get("location") or "", c):
            return f"Listed in {c} (excluded for this profile)"
    return ""


def decide(job: dict, home: str, excluded: list[str]) -> tuple[str, str]:
    """Hard rules on top of the LLM assessment -> (ok | unclear | no, reason)."""
    where = f"{job.get('country') or ''} {job.get('location') or ''}"
    quote = f' ("{job["restriction"]}")' if job.get("restriction") else ""
    if job.get("nationals_only"):
        return "no", "Restricted to nationals/citizens" + quote
    for c in excluded:
        if in_country(where, c):
            return "no", f"Based in {c} (excluded for this profile)"
    mode = job.get("work_mode") or "unknown"
    if mode == "unknown" and job.get("is_remote"):
        mode = "remote"
    if in_country(where, home):
        return "ok", ""          # home country: only nationals-only wording disqualifies
    if mode != "remote":
        return "no", f"{mode.capitalize()} role outside {home}"
    if job.get("elig") == "no":
        return "no", "Remote, but not open to candidates in " + home + quote
    if job.get("elig") == "unclear":
        return "unclear", "Remote, but the posting does not say who may apply"
    return "ok", ""


def run_profile(path: str) -> dict:
    profile = json.load(open(path, encoding="utf-8"))
    slug = os.path.splitext(os.path.basename(path))[0]
    name = profile.get("name") or slug
    home, rights = home_of(profile), rights_of(profile)
    excluded = [c for c in (profile.get("exclude_countries") or []) if c]
    limit = int(profile.get("limit", 50))
    print(f"\n=== {name} | home: {home} | may work in: {', '.join(rights)}"
          f" | excluded: {', '.join(excluded) or 'none'} ===")

    out_path = os.path.join(RESULTS_DIR, f"{slug}.json")
    prev = {}
    if os.path.exists(out_path):
        try:
            prev = json.load(open(out_path, encoding="utf-8"))
        except Exception:
            prev = {}
    signature = json.dumps([home, rights, excluded, profile.get("job_type"),
                            profile.get("resume")], sort_keys=True)
    if prev and prev.get("signature") != signature:
        print("  profile rules or resume changed - re-screening everything")
        prev["rejected"] = []
        for j in prev.get("jobs_newest_first", []):
            for k in ("elig", "fit", "why", "status", "note", "skills", "level", "domain",
                      "work_mode", "country", "nationals_only", "restriction"):
                j.pop(k, None)
    rejected = [r for r in prev.get("rejected", []) if isinstance(r, dict) and r.get("url")]
    rejected_urls = {r["url"] for r in rejected}

    found = search(profile)
    print(f"  gathered {len(found)} unique candidates this run")

    # merge: earlier jobs first (keep their scores), then anything new
    pool, seen_url, seen_key = [], set(), set()
    for j in list(prev.get("jobs_newest_first", [])) + found:
        url = j.get("url")
        if not url or url in seen_url or url in rejected_urls or too_old(j):
            continue
        if _excluded(j.get("title"), profile.get("exclusions")):
            continue        # exclusions apply to earlier results too, not only new ones
        k = _key(j)
        if k in seen_key:
            continue
        seen_url.add(url)
        seen_key.add(k)
        pool.append(j)

    def reject(job, reason):
        rejected.append({"title": job.get("title"), "company": job.get("company"),
                         "location": job.get("location"), "url": job.get("url"),
                         "source": job.get("source"), "reason": reason})

    # 3. cheap screen
    survivors = []
    for j in pool:
        reason = "" if "elig" in j else prefilter(j, excluded)
        if reason:
            reject(j, reason)
        else:
            survivors.append(j)

    # 4. assess the ones not yet scored (home-country jobs first, then newest)
    resume_file = profile.get("resume")
    resume_text = read_resume(os.path.join(RESUMES_DIR, resume_file)) if resume_file else ""
    resume_readable = bool(resume_text) and rank.LAST_RESUME_READABLE
    if resume_file and not resume_text:
        print(f"  [warn] resume '{resume_file}' could not be read")
    elif resume_file and not resume_readable:
        print("  [warn] resume has no machine-readable text - a real ATS would likely see it as blank")
    todo = [j for j in survivors if "elig" not in j]
    todo.sort(key=lambda j: str(j.get("date_posted") or ""), reverse=True)
    todo.sort(key=lambda j: not in_country(j.get("location") or "", home))   # stable
    assessed = assess(todo[:MAX_ASSESS_PER_RUN], resume_text, profile, home, rights) if resume_text else 0
    print(f"  assessed {assessed} of {len(todo)} unscored jobs")

    # 5. hard rules
    kept, pending = [], []
    for j in survivors:
        if "elig" not in j:
            j["fit"], j["why"] = None, ("Not scored yet - will be scored on the next run"
                                        if resume_text else "Add a resume to this profile to score it")
            pending.append(j)
            continue
        status, reason = decide(j, home, excluded)
        floor = int(profile.get("min_fit") or MIN_FIT)
        if status != "no" and (j.get("fit") or 0) < floor:
            status, reason = "no", f"Weak match for this resume ({j.get('fit')}% fit)"
        if status == "no":
            reject(j, reason)
            continue
        j["status"], j["note"] = status, reason
        kept.append(j)

    kept.sort(key=lambda j: (j.get("fit") or 0) - (UNCLEAR_PENALTY if j.get("status") == "unclear" else 0),
              reverse=True)
    kept = kept[:limit]
    # ATS keyword match for everything kept (back-fill keywords where missing)
    need = [j for j in kept if "ats_keywords" not in j and j.get("description")]
    if need and resume_text:
        print(f"  extracting ATS keywords for {extract_keywords(need)} of {len(need)} jobs")
    for j in kept:
        ats_score(j, resume_text)
    pending.sort(key=lambda j: str(j.get("date_posted") or ""), reverse=True)
    pending = pending[:KEEP_PENDING]
    rejected = rejected[-REJECT_MEMORY:]

    sources = {}
    for j in kept:
        sources[j.get("source") or "?"] = sources.get(j.get("source") or "?", 0) + 1
    result = {
        "profile": name,
        "signature": signature,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "query": {k: profile.get(k) for k in ("keywords", "home_country", "work_rights",
                                              "exclude_countries", "remote", "job_type",
                                              "freshness", "exclusions")},
        "count": len(kept),
        "resume": os.path.basename(resume_file) if resume_file else "",
        "resume_readable": resume_readable if resume_file else None,
        "stats": {"eligible": sum(1 for j in kept if j.get("status") == "ok"),
                  "unclear": sum(1 for j in kept if j.get("status") == "unclear"),
                  "pending": len(pending), "filtered_out": len(rejected),
                  "sources": sources},
        "jobs_newest_first": kept + pending,
        "rejected": rejected,
    }
    print(f"  kept {len(kept)} ({result['stats']['eligible']} eligible, "
          f"{result['stats']['unclear']} unclear) | pending {len(pending)} | "
          f"filtered out {len(rejected)} | sources {sources}")
    json.dump(sanitize(result), open(out_path, "w", encoding="utf-8"),
              ensure_ascii=False, indent=2, allow_nan=False)
    return {"slug": slug, "profile": name, "count": len(kept),
            "generated_at": result["generated_at"]}


def main():
    os.makedirs(RESULTS_DIR, exist_ok=True)
    profiles = sorted(glob.glob(os.path.join(PROFILES_DIR, "*.json")))
    if not profiles:
        print("No profiles found in profiles/. Add one and re-run.")
        return
    index = []
    for p in profiles:
        try:
            index.append(run_profile(p))
        except Exception as e:
            print(f"[error] profile {p} failed: {type(e).__name__}: {e}")
            slug = os.path.splitext(os.path.basename(p))[0]
            old_path = os.path.join(RESULTS_DIR, f"{slug}.json")
            if os.path.exists(old_path):
                try:
                    o = json.load(open(old_path, encoding="utf-8"))
                    index.append({"slug": slug, "profile": o.get("profile", slug),
                                  "count": o.get("count", 0), "stale": True,
                                  "generated_at": o.get("generated_at")})
                except Exception:
                    pass
    json.dump({"profiles": index, "generated_at": datetime.now(timezone.utc).isoformat()},
              open(os.path.join(RESULTS_DIR, "index.json"), "w"), indent=2)
    print(f"\nDone. {len(index)} profile(s) written to data/results/")


if __name__ == "__main__":
    main()
