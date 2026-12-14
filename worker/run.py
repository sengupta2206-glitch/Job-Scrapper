"""
run.py — orchestrator. For every profile in profiles/, search jobs, rank them
against that profile's resume, and write data/results/<profile>.json.

Run locally:   python worker/run.py
In CI:         invoked by .github/workflows/daily.yml
"""
from __future__ import annotations
import glob
import json
import os
from datetime import datetime, timezone

from search_jobs import search
from rank import read_resume, rank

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

    jobs = rank(jobs, resume_text, model=profile.get("model", os.environ.get("GEMINI_MODEL", "gemini-flash-lite-latest")))

    # A fit-sorted view for the dashboard, alongside the newest-first list.
    scored = [j for j in jobs if isinstance(j.get("fit"), (int, float))]
    top = sorted(scored, key=lambda j: j["fit"], reverse=True)[:10]

    return {
        "profile": name,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "query": {k: profile.get(k) for k in
                  ("keywords", "locations", "remote", "job_type", "freshness", "exclusions")},
        "count": len(jobs),
        "jobs_newest_first": jobs,
        "top_matches": top,
    }


def main():
    os.makedirs(RESULTS_DIR, exist_ok=True)
    profiles = sorted(glob.glob(os.path.join(PROFILES_DIR, "*.json")))
    if not profiles:
        print("No profiles found in profiles/. Add one and re-run.")
        return
    index = []
    for p in profiles:
        try:
            result = run_profile(p)
        except Exception as e:
            print(f"[error] profile {p} failed: {e}")
            continue
        slug = os.path.splitext(os.path.basename(p))[0]
        out = os.path.join(RESULTS_DIR, f"{slug}.json")
        # Resilience: if this run got 0 (usually a board block, not a real
        # absence), keep the last non-empty results instead of wiping them.
        if result["count"] == 0 and os.path.exists(out):
            try:
                prev = json.load(open(out, encoding="utf-8"))
                if prev.get("count", 0) > 0:
                    prev["stale"] = True
                    prev["last_attempt"] = result["generated_at"]
                    json.dump(prev, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
                    print(f"  run returned 0 (boards likely blocked) — kept previous {prev['count']} results")
                    index.append({"slug": slug, "profile": result["profile"],
                                  "count": prev["count"], "stale": True,
                                  "generated_at": prev.get("generated_at")})
                    continue
            except Exception:
                pass
        json.dump(result, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        print(f"  wrote {out}")
        index.append({"slug": slug, "profile": result["profile"],
                      "count": result["count"], "generated_at": result["generated_at"]})
    json.dump({"profiles": index, "generated_at": datetime.now(timezone.utc).isoformat()},
              open(os.path.join(RESULTS_DIR, "index.json"), "w"), indent=2)
    print(f"\nDone. {len(index)} profile(s) written to data/results/")


if __name__ == "__main__":
    main()
