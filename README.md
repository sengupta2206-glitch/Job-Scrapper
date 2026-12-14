# Job Scrapper

A personal job hunter. A daily GitHub Actions worker searches job boards for
each profile you define, ranks every opening against your resume with Gemini
Flash-Lite, and writes the results into `data/results/`. (Phase 2 adds a Vercel
dashboard on top.)

## How it works
```
profiles/*.json  ──►  worker/run.py  ──►  data/results/*.json
   (your searches)     JobSpy + Gemini        (ranked openings)
```
- **JobSpy** pulls postings from LinkedIn, Indeed, Google, Glassdoor, ZipRecruiter.
- **Gemini Flash-Lite** scores each job 0–100 against the profile's resume, with a reason.
- **GitHub Actions** runs it daily (08:00 Dubai) and commits the results back.

## Setup (Phase 1)
1. **Add your Gemini key** — repo *Settings → Secrets and variables → Actions →
   New repository secret*, name `GEMINI_API_KEY`. (Get a free key at
   https://aistudio.google.com — the free tier's Flash-Lite allows 500 req/day.)
2. **Add resumes** — put your resume files in `resumes/` (see that folder's README).
3. **Edit profiles** — each file in `profiles/` is one saved search. Fields:
   | field | meaning |
   |---|---|
   | `name` | display name |
   | `keywords` | roles/skills to search |
   | `exclusions` | drop postings whose title contains any of these |
   | `locations` | list of places; empty = worldwide/remote |
   | `remote` | `true` = remote only |
   | `job_type` | `internship` / `fulltime` / `parttime` / `contract` / `null` |
   | `freshness` | `1h` `6h` `24h` `72h` `1w` (hour is the floor, not minutes) |
   | `limit` | max results (default 50) |
   | `country` | `country_indeed` when Indeed is used |
   | `resume` | filename in `resumes/` to rank against |
4. **Run it** — *Actions* tab → *Daily job search* → *Run workflow*. Or wait for
   the daily schedule.

## Run locally
```
pip install -r worker/requirements.txt
export GEMINI_API_KEY=your_key        # optional; without it, keyword-overlap scoring
python worker/run.py
```

## Honest limits
- **Poster email** is almost never published by boards — the `email` field is
  usually empty. Not a bug; the data isn't there.
- **Freshness** is hour-level, not minute-level.
- **LinkedIn** rate-limits from shared CI IPs; the worker leans on Indeed/Google
  and treats LinkedIn as a bonus. For heavy LinkedIn use, add proxies to JobSpy.
- Without a Gemini key, ranking falls back to keyword overlap (works, but dumb).
