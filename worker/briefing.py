"""
briefing.py — pre-application briefing for ONE job, for ONE profile.

Two Gemini calls, kept separate on purpose:
  A. FIT (no web access, JSON)  requirement-by-requirement check of the posting
     against the resume. The screening estimate is then CALCULATED IN CODE from
     the counts — the model never produces the number.
  B. COMPANY RESEARCH (Google Search grounding, plain text)  employee voices,
     salary, issues, interview questions, selection/rejection signals.
     Only kept when the API reports real search sources; otherwise every
     section reads "Not found" — nothing is filled in from general knowledge.

Invoked by .github/workflows/briefing.yml with BRIEF_SLUG and BRIEF_URL.
Writes data/briefings/<slug>/<id>.json   (id = first 16 hex of sha1(url)).
"""
from __future__ import annotations
import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime, timezone

import requests

from rank import read_resume, GEMINI_URL, DEFAULT_MODEL

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEIGHTS = {"must": 0.5, "ats": 0.3, "level": 0.2}

SECTIONS = [
    ("voices", "EMPLOYEE VOICES"),
    ("salary", "SALARY"),
    ("issues", "ISSUES EMPLOYEES REPORT"),
    ("questions", "INTERVIEW QUESTIONS REPORTED"),
    ("selected", "WHAT GETS CANDIDATES SELECTED"),
    ("rejected", "WHAT GETS CANDIDATES REJECTED"),
    ("before", "BEFORE YOU APPLY"),
]
NOT_FOUND = "Not found"


def job_id(url: str) -> str:
    return hashlib.sha1(url.encode("utf-8")).hexdigest()[:16]


def situation(profile: dict) -> str:
    home = profile.get("home_country") or "United Arab Emirates"
    rights = [c for c in (profile.get("work_rights") or [home]) if c]
    s = f"Lives in {home}. Has the legal right to work only in: {', '.join(rights)}."
    if profile.get("job_type"):
        s += f" Looking for {profile['job_type']} roles."
    return s


# ---------------------------------------------------------------- A. fit

def fit_prompt(resume: str, job: dict, sit: str) -> str:
    return (
        "You are screening ONE candidate against ONE job posting. Work only from the two texts "
        "below. Do not assume anything that is not written in them.\n\n"
        f"CANDIDATE SITUATION: {sit}\n\nRESUME:\n{resume[:7000]}\n\n"
        f"JOB: {job.get('title')} at {job.get('company')} ({job.get('location')})\n"
        f"POSTING:\n{(job.get('description') or '')[:3000]}\n\n"
        "Return ONE JSON object with exactly these keys:\n"
        '"requirements": every distinct requirement the posting states (maximum 14). Each item:\n'
        '   {"requirement": a short phrase copied or closely paraphrased from the posting,\n'
        '    "type": "must" if the posting states it as required or it is a core duty, else "nice",\n'
        '    "status": "met", "partly" or "not",\n'
        '    "evidence": the exact resume wording that proves it, or "" if there is none,\n'
        '    "blocking": true only if status is "not" AND the posting presents it as mandatory '
        "(minimum years, degree, licence, language, nationality, location), else false}\n"
        '"add": a list of up to 5 plain strings (not objects), each one change to the resume or application for THIS job. Each must name the '
        "requirement or keyword from the posting it addresses, and must be true of the candidate "
        "according to the resume. If a gap is real and cannot be fixed by wording, say that.\n"
        '"summary": one sentence that states the counts (how many requirements met, partly, not).\n'
        "Return ONLY the JSON object."
    )


def run_fit(api_key: str, resume: str, job: dict, sit: str) -> dict:
    if not (job.get("description") or "").strip():
        return {"available": False, "reason": "The job board gave no description for this posting, "
                                              "so its requirements cannot be checked."}
    raw = _call_gemini_obj(api_key, fit_prompt(resume, job, sit))
    reqs = []
    for r in raw.get("requirements") or []:
        if not isinstance(r, dict) or not r.get("requirement"):
            continue
        status = str(r.get("status") or "not").lower()
        reqs.append({
            "requirement": str(r["requirement"])[:200],
            "type": "must" if str(r.get("type") or "must").lower() == "must" else "nice",
            "status": status if status in ("met", "partly", "not") else "not",
            "evidence": str(r.get("evidence") or "")[:240],
            "blocking": bool(r.get("blocking")) and status == "not",
        })
    return {"available": True, "requirements": reqs[:14],
            "add": [(" ".join(str(v) for v in a.values()) if isinstance(a, dict) else str(a))[:300]
                    for a in (raw.get("add") or [])][:5],
            "summary": str(raw.get("summary") or "")[:300]}


def _call_gemini_obj(api_key: str, prompt: str) -> dict:
    """JSON-mode call that returns an object (rank._call_gemini expects an array)."""
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.1, "response_mime_type": "application/json"}}
    last = None
    for attempt in range(4):
        r = requests.post(GEMINI_URL.format(model=DEFAULT_MODEL), params={"key": api_key},
                          json=body, timeout=120)
        if r.status_code in (429, 500, 503):
            last = f"HTTP {r.status_code}"
            time.sleep(20 * (attempt + 1))
            continue
        r.raise_for_status()
        text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
        m = re.search(r"\{.*\}", text, re.S)
        return json.loads(m.group(0) if m else text)
    raise RuntimeError(f"Gemini unavailable after retries ({last})")


def screening(fit: dict, job: dict) -> dict:
    """The estimate is arithmetic on counted facts. Nothing here is the model's opinion."""
    if not fit.get("available"):
        return {"available": False, "reason": fit.get("reason", "")}
    musts = [r for r in fit["requirements"] if r["type"] == "must"] or fit["requirements"]
    if not musts:
        return {"available": False, "reason": "The posting lists no checkable requirements."}
    met = sum(r["status"] == "met" for r in musts)
    partly = sum(r["status"] == "partly" for r in musts)
    not_met = sum(r["status"] == "not" for r in musts)
    must_pct = 100 * (met + 0.5 * partly) / len(musts)
    parts = [{"label": "Required items met", "detail": f"{met} met, {partly} partly, {not_met} not, of {len(musts)}",
              "value": round(must_pct), "weight": WEIGHTS["must"]}]
    if isinstance(job.get("ats"), (int, float)):
        parts.append({"label": "ATS keyword match", "detail": "share of the posting's scan terms found in the resume",
                      "value": int(job["ats"]), "weight": WEIGHTS["ats"]})
    if isinstance(job.get("level"), (int, float)):
        parts.append({"label": "Seniority match", "detail": "level asked for vs level shown in the resume",
                      "value": int(job["level"]), "weight": WEIGHTS["level"]})
    total_w = sum(p["weight"] for p in parts)
    for p in parts:
        p["weight"] = round(p["weight"] / total_w, 2)          # renormalise if a part is missing
    score = round(sum(p["value"] * p["weight"] for p in parts))
    return {"available": True, "score": score, "parts": parts,
            "formula": " + ".join(f"{p['value']} x {p['weight']}" for p in parts) + f" = {score}",
            "blocking": [r["requirement"] for r in musts if r["blocking"]]}


# ---------------------------------------------------------------- B. research

def research_prompt(job: dict) -> str:
    company, title, loc = job.get("company") or "", job.get("title") or "", job.get("location") or ""
    heads = "\n".join(f"{h}" for _, h in SECTIONS)
    return (
        f'Research the employer "{company}" ({loc}) for a candidate considering the role "{title}". '
        "Use Google Search. Look for what employees and candidates have written about THIS company on "
        "review sites and forums (Glassdoor, Indeed company reviews, AmbitionBox, Blind, Reddit, "
        "Comparably, Levels.fyi, GulfTalent, Bayt, LinkedIn) and for recent news about it.\n\n"
        "Write these sections in this order. Start each with its heading on its own line, in capitals, "
        f"exactly as written here:\n{heads}\n\n"
        "What each section must contain:\n"
        "EMPLOYEE VOICES: one paragraph on what current and former employees say about culture, "
        "management, workload and growth; say how many sources and how recent.\n"
        "SALARY: the pay reported for this role or the closest role at this company and location, "
        "with currency and period.\n"
        "ISSUES EMPLOYEES REPORT: up to 4 recurring complaints, each with how often it appears.\n"
        "INTERVIEW QUESTIONS REPORTED: up to 6 actual questions or tasks that candidates say they were "
        "given at this company, with the interview stage where stated.\n"
        "WHAT GETS CANDIDATES SELECTED: what candidates, employees or interviewers of this company "
        "say the company looked for, or what successful candidates did.\n"
        "WHAT GETS CANDIDATES REJECTED: the rejection reasons reported for this company.\n"
        "BEFORE YOU APPLY: company size and stage, recent news, visa or sponsorship practice, and "
        "the length and steps of the hiring process.\n\n"
        "STRICT RULES:\n"
        "- Every statement must come from a search result about this specific company. End each "
        "bullet or sentence group with the source site in square brackets, e.g. [Glassdoor].\n"
        f'- If you cannot find company-specific information for a section, write exactly "{NOT_FOUND}" '
        "under its heading. Never substitute generic advice, typical interview questions, industry "
        "averages or information about other companies. Never estimate.\n"
        "- Paraphrase; do not quote at length; do not name individual employees.\n"
        "- Mark anything older than two years as dated.\n"
        "- Plain text. Bullets start with '- '. No tables. Maximum 450 words."
    )


def run_research(api_key: str, job: dict) -> dict:
    empty = {k: NOT_FOUND for k, _ in SECTIONS}
    if not (job.get("company") or "").strip():
        return {"grounded": False, "sections": empty, "sources": [], "queries": [],
                "note": "The posting does not name the company."}
    body = {"contents": [{"parts": [{"text": research_prompt(job)}]}],
            "tools": [{"google_search": {}}],
            "generationConfig": {"temperature": 0.2}}
    resp, last = None, ""
    # Search grounding has its own quota per model, so try each model in turn.
    models = [m.strip() for m in os.environ.get(
        "GEMINI_SEARCH_MODELS", f"{DEFAULT_MODEL},gemini-flash-latest").split(",") if m.strip()]
    for model in models:
        for attempt in range(2):
            r = requests.post(GEMINI_URL.format(model=model), params={"key": api_key},
                              json=body, timeout=180)
            if r.status_code == 200:
                resp = r.json()
                break
            try:
                msg = (r.json().get("error") or {}).get("message", "")[:300]
            except Exception:
                msg = r.text[:300]
            last = f"HTTP {r.status_code}"
            print(f"search grounding on {model}: HTTP {r.status_code} {msg}")
            if r.status_code not in (429, 500, 503) or "quota" in msg.lower():
                break                                   # not a temporary condition for this model
            time.sleep(30)
        if resp is not None:
            break
    if resp is None:
        return search_fallback(api_key, job, empty, last)

    cand = (resp.get("candidates") or [{}])[0]
    text = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts", []))
    meta = cand.get("groundingMetadata") or {}
    sources, seen = [], set()
    for ch in meta.get("groundingChunks") or []:
        web = ch.get("web") or {}
        if web.get("uri") and web["uri"] not in seen:
            seen.add(web["uri"])
            sources.append({"title": web.get("title") or "source", "uri": web["uri"]})
    queries = [q for q in (meta.get("webSearchQueries") or []) if q]

    if not sources:
        return search_fallback(api_key, job, empty, "search returned no sources")
    return {"grounded": True, "sections": split_sections(text), "sources": sources[:20],
            "queries": queries[:8], "note": ""}


# ---------------------------------------------------------------- B2. keyless search path
# Used when Google Search grounding is not available on the key (free tier has no quota for it).
# We run the searches ourselves, hand Gemini ONLY the retrieved excerpts, and keep a section
# only if it cites one of them. Uncited text is discarded in code.

SUFFIX_RE = re.compile(r"\b(llc|l\.l\.c|ltd|limited|inc|fz-?llc|fze|fzco|dmcc|pjsc|plc|gmbh|co|corp|"
                       r"corporation|group|holding|holdings|technologies|technology)\b\.?", re.I)


def core_name(company: str) -> str:
    return re.sub(r"\s+", " ", SUFFIX_RE.sub(" ", company)).strip(" .,-").lower() or company.lower()


BACKENDS = [b.strip() for b in os.environ.get("SEARCH_BACKENDS", "duckduckgo,brave,bing,yahoo,google").split(",")]


def web_search(query: str, n: int = 6) -> list[dict]:
    """Keyless web search. Tries each engine until one returns results with real page addresses."""
    try:
        from ddgs import DDGS
    except ImportError:
        from duckduckgo_search import DDGS
    for backend in list(BACKENDS):
        try:
            rows = DDGS().text(query, max_results=n, backend=backend)
        except Exception as e:
            print(f"search via {backend} failed ({query[:40]}): {str(e)[:100]}")
            continue
        out = [{"title": (r.get("title") or "")[:140], "uri": r.get("href") or "", "text": r.get("body") or ""}
               for r in rows or [] if str(r.get("href") or "").startswith("http")]
        if len(out) >= 2:
            if BACKENDS[0] != backend:               # remember the engine that works on this runner
                BACKENDS.remove(backend)
                BACKENDS.insert(0, backend)
            return out
    return []


WORK_RE = re.compile(r"interview|review|salar|employee|career|job|hiring|recruit|work(ing|place)? |culture|"
                     r"glassdoor|ambitionbox|indeed|comparably|levels\.fyi|linkedin|company|agency|team", re.I)


def gemini_text(api_key: str, prompt: str) -> str:
    body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 0.1}}
    last = ""
    for attempt in range(4):
        r = requests.post(GEMINI_URL.format(model=DEFAULT_MODEL), params={"key": api_key},
                          json=body, timeout=120)
        if r.status_code in (429, 500, 503):
            last = f"HTTP {r.status_code}"
            time.sleep(20 * (attempt + 1))
            continue
        r.raise_for_status()
        return "".join(p.get("text", "") for p in r.json()["candidates"][0]["content"]["parts"])
    raise RuntimeError(f"Gemini unavailable after retries ({last})")


def read_page(url: str, core: str) -> str:
    """Plain public GET, no login, no retries. Returns readable text or "" if the site says no."""
    try:
        r = requests.get(url, timeout=12, headers={"User-Agent": "Mozilla/5.0 (compatible; job-briefing/1.0)",
                                                    "Accept-Language": "en"})
        if r.status_code != 200 or "html" not in r.headers.get("content-type", ""):
            print(f"  page not readable ({r.status_code}): {url[:70]}")
            return ""
        html = re.sub(r"(?is)<(script|style|noscript|svg|nav|footer|header)[^>]*>.*?</\1>", " ", r.text)
        text = re.sub(r"\s+", " ", re.sub(r"(?s)<[^>]+>", " ", html))
        text = requests.utils.unquote(text).replace("&amp;", "&").replace("&nbsp;", " ").replace("&#39;", "'")
        at = text.lower().find(core)
        if at < 0 or len(text) < 400:
            return ""
        return text[max(0, at - 100):][:4000]
    except Exception as e:
        print(f"  page not readable ({str(e)[:60]}): {url[:70]}")
        return ""


def search_fallback(api_key: str, job: dict, empty: dict, why: str) -> dict:
    company, title, loc = job.get("company") or "", job.get("title") or "", job.get("location") or ""
    core = core_name(company)
    role = re.sub(r"\(.*?\)|[-–|,].*$", "", title).strip() or title
    queries = [
        f'"{company}" interview questions {role}',
        f'"{company}" interview experience glassdoor',
        f'"{company}" employee reviews glassdoor ambitionbox indeed',
        f'"{company}" {role} salary',
        f'"{company}" interview rejected reddit',
        f'"{company}" working there culture management reviews',
        f'"{company}" company news hiring {loc.split(",")[0]}',
    ]
    found, seen = [], set()
    for q in queries:
        for r in web_search(q):
            blob = f"{r['title']} {r['text']} {r['uri']}".lower()
            # keep only results that name this company in the title or excerpt (not just the address)
            # and are about work there, so a same-named product or place cannot leak in
            named = core in f"{r['title']} {r['text']}".lower()
            if (not r["uri"] or r["uri"] in seen or not named or len(r["text"]) < 40
                    or not WORK_RE.search(blob)):
                continue
            seen.add(r["uri"])
            found.append(r)
        time.sleep(1.5)
    found = found[:28]
    # Second check, by reading: drop excerpts about a same-named product, place or other company.
    if found:
        try:
            listing = "\n".join(f"[{i + 1}] {r['uri']} | {r['title']} | {r['text'][:300]}" for i, r in enumerate(found))
            verdict = _call_gemini_obj(api_key, (
                f'The employer is "{company}" ({loc}). What it posted: "{title}". About the role: '
                f'"{(job.get("description") or "")[:400]}"\n\nFor each numbered search result below decide '
                "whether it is about THIS organisation as an employer or business (its reviews, interviews, pay, "
                "jobs, news or own website). A result about a different company, a product, a place or anything "
                "else that merely shares the name is not. Then mark which kept results are FIRST-HAND: reviews, "
                "ratings, interview reports or forum posts written by people who worked or interviewed there "
                "(for example Glassdoor, Indeed company reviews, AmbitionBox, Blind, Reddit, Comparably). The "
                "employer's own website, job adverts, recruiter pages, news and interview-guide articles written "
                'by a website are NOT first-hand. Return ONLY JSON: {"keep": [numbers], "firsthand": [numbers]}'
                "\n\n" + listing))
            keep = {int(n) for n in verdict.get("keep") or [] if str(n).isdigit()}
            first = {int(n) for n in verdict.get("firsthand") or [] if str(n).isdigit()}
            print(f"relevance check: kept {len(keep)} of {len(found)}, first-hand {len(first & keep)}")
            for i, r in enumerate(found, 1):
                r["firsthand"] = i in first and core not in re.sub(r"^https?://([^/]+).*$", r"\1", r["uri"]).lower()
            found = [r for i, r in enumerate(found, 1) if i in keep]
            time.sleep(4)
        except Exception as e:
            print(f"relevance check skipped: {str(e)[:100]}")
    print(f"keyless search: {len(found)} company-specific results from {len(queries)} searches")
    if not found:
        return {"grounded": False, "sections": empty, "sources": [], "queries": queries,
                "note": "Searches ran but returned nothing written about this company, so nothing is "
                        "shown rather than guessing."}

    # Read the full public page for a few first-hand sources where the site allows it; the search
    # excerpt alone is one or two sentences. A refused or failed read just keeps the excerpt.
    read = 0
    for r in [x for x in found if x.get("firsthand")][:8]:
        page = read_page(r["uri"], core)
        if page:
            r["text"] = (r["text"] + " ... " + page)[:4500]
            read += 1
    print(f"full pages read: {read}")

    listing = "\n".join(f"[{i + 1}] {r['uri']}\n{r['title']}\n{r['text'][:4500 if r.get('firsthand') else 700]}\n"
                        for i, r in enumerate(found))
    prompt = (research_prompt(job).split("STRICT RULES:")[0]
              .replace("Use Google Search. Look for", "Below are search-result excerpts. Use them for")
              + "STRICT RULES:\n"
              "- Use ONLY the numbered excerpts below. You have no other knowledge of this company. "
              "Do not add anything that is not written in an excerpt.\n"
              "- After every sentence or bullet put the number(s) of the excerpt it comes from in square "
              "brackets, e.g. [3] or [2][7]. A statement with no number will be deleted.\n"
              f"- Ignore excerpts about a different organisation with a similar name; the employer is "
              f'"{company}" ({loc}).\n'
              f'- If the excerpts do not cover a section, write exactly "{NOT_FOUND}" under its heading. '
              "Never substitute generic advice, typical interview questions or industry averages.\n"
              "- EMPLOYEE VOICES, ISSUES, INTERVIEW QUESTIONS, WHAT GETS CANDIDATES SELECTED and WHAT GETS "
              "CANDIDATES REJECTED may use only what employees or candidates themselves reported. The "
              "employer's own job advert or website, and interview guides written by a website, do not count.\n"
              "- Copy every figure exactly as the excerpt gives it: same number, same currency, same period, "
              "and say which role and country it refers to. Never convert, round, average or annualise. "
              "One line per figure.\n"
              "- Give the year of a report where the excerpt shows it. Do not name individual employees.\n"
              "- Plain text. Bullets start with '- '. No tables. Maximum 450 words.\n\n"
              f"EXCERPTS:\n{listing}")
    sections = split_sections(gemini_text(api_key, prompt))

    def digits(t: str) -> str:
        return re.sub(r"(?<=\d)[,\s](?=\d{3})", "", t)

    VOICE_SECTIONS = {"voices", "issues", "questions", "selected", "rejected"}
    used = set()
    for key, body in sections.items():
        kept = []
        for line in body.splitlines():
            nums = [int(n) for n in re.findall(r"\[(\d{1,2})\]", line) if 1 <= int(n) <= len(found)]
            if not nums:
                continue                                     # rule 1: no source, no line
            cited = [found[n - 1] for n in nums]
            if key in VOICE_SECTIONS and not any(c.get("firsthand") for c in cited):
                continue                                     # rule 2: must rest on employee/candidate reports
            evidence = digits(" ".join(f"{c['title']} {c['text']}" for c in cited))
            figures = re.findall(r"\d[\d.]*\d|\d", digits(re.sub(r"\[\d{1,2}\]", "", line)))
            if any(f.rstrip(".") not in evidence for f in figures):
                continue                                     # rule 3: every figure must be in the excerpt
            if key == "salary" and not any(float(f.rstrip(".")) > 0 for f in figures):
                continue                                     # a pay line with no actual amount is noise
            kept.append(line)
            used.update(nums)
        sections[key] = "\n".join(kept).strip() or NOT_FOUND
    order = sorted(used)
    renum = {old: new for new, old in enumerate(order, 1)}
    for key in sections:
        sections[key] = re.sub(r"\[(\d{1,2})\]",
                               lambda m: f"[{renum[int(m.group(1))]}]" if int(m.group(1)) in renum else "",
                               sections[key])
    sources = [{"title": f"[{renum[o]}] {found[o - 1]['title'][:110]}", "uri": found[o - 1]["uri"],
                "excerpt": found[o - 1]["text"][:280], "firsthand": bool(found[o - 1].get("firsthand"))} for o in order]
    for o in order:
        print(f"  source [{renum[o]}] {found[o - 1]['uri'][:90]} :: {found[o - 1]['text'][:160]!r}")
    if not sources:
        return {"grounded": False, "sections": empty, "sources": [], "queries": queries,
                "note": "The search results did not contain usable reports about this company."}
    return {"grounded": True, "mode": "excerpts", "sections": sections, "sources": sources, "queries": queries,
            "note": f"Built from search-result excerpts of {len(sources)} pages (the numbers in brackets match "
                    "the sources below). Statements without a source, figures not present in the source, and interview or "
                    "culture points not taken from employee or candidate reports were removed automatically."}


def split_sections(text: str) -> dict:
    marks = []
    for key, head in SECTIONS:
        m = re.search(r"^[#*\s]*" + re.escape(head) + r"[*:\s]*$", text, re.I | re.M)
        if m:
            marks.append((m.start(), m.end(), key))
    marks.sort()
    out = {k: NOT_FOUND for k, _ in SECTIONS}
    for i, (start, end, key) in enumerate(marks):
        stop = marks[i + 1][0] if i + 1 < len(marks) else len(text)
        body = text[end:stop].strip().strip("*").strip()
        out[key] = body[:1800] if body else NOT_FOUND
    return out


# ---------------------------------------------------------------- main

def main():
    slug = os.environ.get("BRIEF_SLUG", "").strip()
    url = os.environ.get("BRIEF_URL", "").strip()
    if not re.fullmatch(r"[a-z0-9-]{1,60}", slug) or not url.startswith("http"):
        sys.exit("BRIEF_SLUG and BRIEF_URL are required")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    profile = json.load(open(os.path.join(ROOT, "profiles", f"{slug}.json"), encoding="utf-8"))
    results = json.load(open(os.path.join(ROOT, "data", "results", f"{slug}.json"), encoding="utf-8"))
    job = next((j for j in results.get("jobs_newest_first", []) if j.get("url") == url), None)
    if job is None:
        sys.exit("That job is no longer in this profile's results")

    out_dir = os.path.join(ROOT, "data", "briefings", slug)
    os.makedirs(out_dir, exist_ok=True)
    out = {"id": job_id(url), "url": url, "slug": slug, "title": job.get("title"),
           "company": job.get("company"), "location": job.get("location"),
           "generated_at": datetime.now(timezone.utc).isoformat(), "model": DEFAULT_MODEL}

    if not api_key:
        out["error"] = "The Gemini key is not available to the worker."
    else:
        resume_file = profile.get("resume")
        resume = read_resume(os.path.join(ROOT, "resumes", resume_file)) if resume_file else ""
        if not resume:
            fit = {"available": False, "reason": "This profile has no readable resume."}
        else:
            try:
                fit = run_fit(api_key, resume, job, situation(profile))
            except Exception as e:
                fit = {"available": False, "reason": f"The fit check could not be completed ({str(e)[:120]})."}
        out["fit"] = fit
        out["screening"] = screening(fit, job)
        time.sleep(4)
        try:
            out["research"] = run_research(api_key, job)
        except Exception as e:
            out["research"] = {"grounded": False, "sections": {k: NOT_FOUND for k, _ in SECTIONS},
                               "sources": [], "queries": [],
                               "note": f"Web research could not be run ({str(e)[:120]})."}
        print(f"fit: {'ok' if fit.get('available') else fit.get('reason')} | screening: "
              f"{out['screening'].get('score')} | research grounded: {out['research']['grounded']} "
              f"({len(out['research']['sources'])} sources) {out['research'].get('note', '')}")

    path = os.path.join(out_dir, f"{out['id']}.json")
    json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print("wrote", path)


if __name__ == "__main__":
    main()
