"""
rank.py — screen and score jobs against one candidate.

For every job Gemini returns:
  skills / level / domain   three 0-100 sub-scores  -> weighted into `fit`
  work_mode, country        where and how the job is done
  nationals_only            restricted to / preferring citizens of a country
  eligible                  yes / no / unclear for THIS candidate's situation
  restriction               the phrase in the posting that decided eligibility
run.py then applies the profile's hard rules (home country, excluded countries,
remote-only outside home) on top of this assessment.
"""
from __future__ import annotations
import json
import os
import re
import time

import requests

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
DEFAULT_MODEL = os.environ.get("GEMINI_MODEL", "gemini-flash-lite-latest")
BATCH = 8            # jobs per request
PACE = 5             # seconds between requests (free tier is rate-limited per minute)
WEIGHTS = {"skills": 0.5, "level": 0.3, "domain": 0.2}

# Phrases that mean "not open to ordinary applicants" — rejected without an LLM call.
NATIONALS_RE = re.compile(
    r"\b(uae|emirati|saudi|kuwaiti|qatari|omani|bahraini|gcc)\s+nationals?\b"
    r"|emirati[sz]ation|\bnationals?\s+(only|preferred)\b|\bcitizens?\s+only\b"
    r"|\bcitizenship\s+(is\s+)?required\b|security\s+clearance",
    re.I)


def nationals_phrase(job: dict) -> str:
    m = NATIONALS_RE.search(f"{job.get('title') or ''} {job.get('description') or ''}")
    return m.group(0) if m else ""


# ---------------------------------------------------------------- resume

def read_resume(path: str) -> str:
    if not path or not os.path.exists(path):
        return ""
    low = path.lower()
    text = ""
    try:
        if low.endswith(".pdf"):
            from pypdf import PdfReader
            text = "\n".join((p.extract_text() or "") for p in PdfReader(path).pages)
        elif low.endswith(".docx"):
            import docx
            text = "\n".join(p.text for p in docx.Document(path).paragraphs)
        else:
            with open(path, encoding="utf-8", errors="ignore") as f:
                text = f.read()
    except Exception as e:
        print(f"  [warn] could not read resume {path}: {e}")

    # Design/vector PDFs often yield no extractable text. Fall back to Gemini,
    # which reads the PDF visually (no OCR dependencies needed).
    if low.endswith(".pdf") and len(text.strip()) < 100:
        key = os.environ.get("GEMINI_API_KEY", "").strip()
        if key:
            print("  resume text not extractable - reading PDF with Gemini")
            g = _gemini_extract_pdf(path, key, DEFAULT_MODEL)
            if len(g.strip()) >= 100:
                return g
            print("  Gemini PDF read also returned little text")
    return text


def _gemini_extract_pdf(path: str, api_key: str, model: str) -> str:
    import base64
    try:
        data = base64.b64encode(open(path, "rb").read()).decode()
        body = {
            "contents": [{"parts": [
                {"inline_data": {"mime_type": "application/pdf", "data": data}},
                {"text": "Return the full plain text contents of this resume, "
                         "including all skills, experience and education. Text only."},
            ]}],
            "generationConfig": {"temperature": 0},
        }
        r = requests.post(GEMINI_URL.format(model=model), params={"key": api_key},
                          json=body, timeout=90)
        r.raise_for_status()
        return r.json()["candidates"][0]["content"]["parts"][0]["text"]
    except Exception as e:
        print(f"  [warn] Gemini PDF extraction failed: {e}")
        return ""


# ---------------------------------------------------------------- prompt

def _situation(profile: dict, home: str, rights: list[str]) -> str:
    s = (f"The candidate lives in {home} and has the legal right to work ONLY in: "
         f"{', '.join(rights)}. They hold no other citizenship, residence visa or work "
         f"permit, and will not relocate.")
    if profile.get("job_type"):
        s += f" They are looking for {profile['job_type']} roles."
    return s


def _prompt(resume: str, batch: list[dict], situation: str) -> str:
    blocks = []
    for i, j in enumerate(batch):
        blocks.append(
            f"[{i}] TITLE: {j.get('title')}\n"
            f"COMPANY: {j.get('company') or ''}\n"
            f"LISTED LOCATION: {j.get('location') or 'not stated'}\n"
            f"BOARD SAYS REMOTE: {j.get('is_remote')}\n"
            f"BOARD SAYS OPEN TO: {j.get('region_note') or 'not stated'}\n"
            f"DESCRIPTION: {(j.get('description') or 'not available')[:1300]}")
    return (
        "You are a meticulous recruiter screening job postings for ONE candidate. "
        "Be strict and honest; never inflate.\n\n"
        f"CANDIDATE SITUATION: {situation}\n\n"
        f"RESUME:\n{resume[:6000]}\n\n"
        "JOBS:\n" + "\n\n".join(blocks) + "\n\n"
        "For EACH job return one JSON object with exactly these keys:\n"
        '"i": the job index\n'
        '"skills": 0-100, how much of what the job requires (skills, tools, methods) the resume proves\n'
        '"level": 0-100, how well the seniority and years required match the candidate '
        "(a senior role for a student is low; an internship for a veteran is low)\n"
        '"domain": 0-100, relevance of the candidate\'s industry/product experience\n'
        '"work_mode": "remote", "hybrid", "onsite" or "unknown"\n'
        '"country": the country the job is based in, or "" if it is genuinely location-independent\n'
        '"nationals_only": true if the posting is restricted to, or prefers, citizens/nationals '
        "of a country (e.g. \"UAE Nationals preferred\", Emiratisation, \"US citizens only\", "
        "security clearance), else false\n"
        '"eligible": "yes", "no" or "unclear" - can THIS candidate take the job?\n'
        "   - based in a country where the candidate has the right to work: \"yes\" (unless nationals_only)\n"
        "   - based anywhere else: \"yes\" ONLY if it is remote AND explicitly open worldwide or to "
        "the candidate's region (e.g. \"work from anywhere\", \"global\", \"worldwide\", \"EMEA\", "
        "\"Middle East\", \"Asia\")\n"
        "   - \"no\" if it needs residence, work authorisation, a visa, or being located in a "
        "country/region the candidate is not in (e.g. \"US only\", \"must be authorised to work in "
        "the UK\", \"EU residents\", \"LATAM only\"), or if it is on-site/hybrid elsewhere\n"
        "   - \"unclear\" if it is remote but the posting does not say who may apply\n"
        '"restriction": the exact phrase from the posting that decided eligibility, or ""\n'
        '"reason": one line - strongest matches and the single biggest gap\n\n'
        "Return ONLY a JSON array, one object per job."
    )


def _call_gemini(api_key: str, model: str, prompt: str) -> list[dict]:
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.1, "response_mime_type": "application/json"}}
    last = None
    for attempt in range(4):
        r = requests.post(GEMINI_URL.format(model=model), params={"key": api_key},
                          json=body, timeout=120)
        if r.status_code in (429, 500, 503):
            last = f"HTTP {r.status_code}"
            wait = 20 * (attempt + 1)
            print(f"    Gemini busy ({last}); waiting {wait}s")
            time.sleep(wait)
            continue
        r.raise_for_status()
        text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
        m = re.search(r"\[.*\]", text, re.S)
        return json.loads(m.group(0) if m else text)
    raise RuntimeError(f"Gemini unavailable after retries ({last})")


def _num(v, default=0) -> int:
    try:
        return max(0, min(100, int(round(float(v)))))
    except Exception:
        return default


def _apply(job: dict, a: dict) -> None:
    job["skills"], job["level"], job["domain"] = _num(a.get("skills")), _num(a.get("level")), _num(a.get("domain"))
    job["fit"] = int(round(sum(job[k] * w for k, w in WEIGHTS.items())))
    job["why"] = str(a.get("reason") or "")[:300]
    job["work_mode"] = str(a.get("work_mode") or "unknown").lower()
    job["country"] = str(a.get("country") or "")
    job["nationals_only"] = bool(a.get("nationals_only"))
    elig = str(a.get("eligible") or "unclear").lower()
    job["elig"] = elig if elig in ("yes", "no", "unclear") else "unclear"
    job["restriction"] = str(a.get("restriction") or "")[:200]


def assess(jobs: list[dict], resume_text: str, profile: dict, home: str,
           rights: list[str], model: str = DEFAULT_MODEL) -> int:
    """Score `jobs` in place. Returns how many were assessed. Jobs that could
    not be assessed are left untouched so the next run retries them — no fake
    scores are ever written."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not jobs or not resume_text:
        return 0
    if not api_key:
        print("  [warn] GEMINI_API_KEY is not set - jobs left unscored")
        return 0
    situation = _situation(profile, home, rights)
    done = 0
    for start in range(0, len(jobs), BATCH):
        batch = jobs[start:start + BATCH]
        try:
            results = _call_gemini(api_key, model, _prompt(resume_text, batch, situation))
            by_i = {int(a["i"]): a for a in results if isinstance(a, dict) and "i" in a}
            for k, job in enumerate(batch):
                if k in by_i:
                    _apply(job, by_i[k])
                    done += 1
        except Exception as e:
            print(f"  [warn] scoring stopped early: {str(e)[:120]} - the rest retry next run")
            break
        time.sleep(PACE)
    return done
