"""
run.py — orchestrator. For every profile in profiles/, search jobs, rank them
against that profile's resume, and write data/results/<profile>.json.

Run locally:   python worker/run.py
In CI:         invoked by .github/workflows/daily.yml
"""
from __future__ import annotations
import glob
import json
import math
import os
from datetime import datetime, timezone

from search_jobs import search
from rank import read_resume, rank


def sanitize(obj):
    """Convert NaN/Inf (valid in Python, illegal in JSON) to None, recursively,
    so the browser can parse the results files."""
    if isinstance(obj, float):
        return None if (math.isnan(obj) or math.isinf(obj)) else obj
    if isinstance(obj, dict):
        return {k: sanitize(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [sanitize(v) for v in obj]
    return obj

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROFILES_DIR = os.path.join(ROOT, "profiles")
RESUMES_DIR = os.path.join(ROOT, "resumes")
RESULTS_DIR = os.path.join(ROOT, "data", "results")


def run_profile(path: str) -> dict:
    profile = json.load(open(path, encoding="utf-8"))
    name = profile.get("name") or os.path.splitext(os.path.basename(path))[0]
    print(f"\n=== profile: {name} ===")

    jobs = search(profile)
    print(f"  found {len(jobs)} jobs after exclusions/dedup")

    resume_file = profile.get("resume")
    resume_text = read_resume(os.path.join(RESUMES_DIR, resume_file)) if resume_file else ""
    if resume_file and not resume_text:
        print(f"  [warn] resume '{resume_file}' not found/empty in resumes/")

    # Ranking happens after the merge (in main), so carried-over jobs get scored
    # against the current resume too.
    result = {
        "profile": name,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "query": {k: profile.get(k) for k in
                  ("keywords", "locations", "remote", "job_type", "freshness", "exclusions")},
        "count": len(jobs),
        "jobs_newest_first": jobs,
    }
    return result, resume_text


def main():
    os.makedirs(RESULTS_DIR, exist_ok=True)
    profiles = sorted(glob.glob(os.path.join(PROFILES_DIR, "*.json")))
    if not profiles:
        print("No profiles found in profiles/. Add one and re-run.")
        return
    index = []
    for p in profiles:
        try:
            result, resume_text = run_profile(p)
        except Exception as e:
            print(f"[error] profile {p} failed: {e}")
            continue
        slug = os.path.splitext(os.path.basename(p))[0]
        out = os.path.join(RESULTS_DIR, f"{slug}.json")
        # Accumulate: boards block CI IPs and each run grabs only a partial
        # slice, so merge this run's jobs with what we already have (union by
        # URL, newest-first, capped). Running a few times a day builds up to
        # full coverage instead of each run overwriting the last.
        limit = int(json.load(open(p, encoding="utf-8")).get("limit", 50))
        merged = {j["url"]: j for j in result["jobs_newest_first"] if j.get("url")}
        if os.path.exists(out):
            try:
                prev = json.load(open(out, encoding="utf-8"))
                for j in prev.get("jobs_newest_first", []):
                    u = j.get("url")
                    if u and u not in merged:        # keep old ones this run missed
                        merged[u] = j
            except Exception:
                pass
        jobs = sorted(merged.values(), key=lambda j: j.get("date_posted", ""), reverse=True)[:limit]
        # Score any job that doesn't yet have a fit, against the current resume
        # (covers new jobs and carried-over ones). Cheap: only the unscored ones.
        model = os.environ.get("GEMINI_MODEL", "gemini-flash-lite-latest")
        if resume_text:
            unscored = [j for j in jobs if not isinstance(j.get("fit"), (int, float))]
            if unscored:
                print(f"  scoring {len(unscored)} unscored jobs against resume")
                rank(unscored, resume_text, model=model)   # mutates in place
        scored = [j for j in jobs if isinstance(j.get("fit"), (int, float))]
        result["jobs_newest_first"] = jobs
        result["count"] = len(jobs)
        result["top_matches"] = sorted(scored, key=lambda j: j["fit"], reverse=True)[:10]
        json.dump(sanitize(result), open(out, "w", encoding="utf-8"),
                  ensure_ascii=False, indent=2, allow_nan=False)
        print(f"  wrote {out} ({result['count']} jobs after merge)")
        index.append({"slug": slug, "profile": result["profile"],
                      "count": result["count"], "generated_at": result["generated_at"]})
    json.dump({"profiles": index, "generated_at": datetime.now(timezone.utc).isoformat()},
              open(os.path.join(RESULTS_DIR, "index.json"), "w"), indent=2)
    print(f"\nDone. {len(index)} profile(s) written to data/results/")


if __name__ == "__main__":
    main()
