"""
rank.py — score each job's fit against a resume.

Primary: Gemini Flash-Lite (free tier), called over the REST API in batches
so one request scores many jobs — stays well under the free daily quota.
Fallback: if no GEMINI_API_KEY or the API errors, a keyword-overlap score so
the pipeline still produces output.
"""
from __future__ import annotations
import json
import os
import re
import time

import requests

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
DEFAULT_MODEL = os.environ.get("GEMINI_MODEL", "gemini-flash-lite-latest")
BATCH = 10   # jobs per request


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
        print(f"[warn] could not read resume {path}: {e}")

    # Design/vector PDFs often yield no extractable text. Fall back to Gemini,
    # which reads the PDF visually (no OCR dependencies needed).
    if low.endswith(".pdf") and len(text.strip()) < 100:
        key = os.environ.get("GEMINI_API_KEY", "").strip()
        if key:
            print("  resume text not extractable — reading PDF with Gemini")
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


def _prompt(resume: str, batch: list[dict]) -> str:
    jobs = "\n\n".join(
        f"[{i}] {j['title']} at {j.get('company','')}\n{(j.get('description') or '')[:1200]}"
        for i, j in enumerate(batch))
    return (
        "You are a career matcher. Given a candidate resume and job postings, "
        "score each job 0-100 for how well the candidate fits, and give a one-line "
        "reason naming matching strengths and the biggest gap. Be honest; do not "
        "inflate. Hard blockers (seniority far above candidate, location/visa "
        "mismatch) should lower the score sharply.\n\n"
        f"RESUME:\n{resume[:6000]}\n\n"
        f"JOBS:\n{jobs}\n\n"
        'Return ONLY a JSON array like '
        '[{"i":0,"score":82,"reason":"..."}], one object per job index.'
    )


def _call_gemini(api_key: str, model: str, prompt: str) -> list[dict]:
    url = GEMINI_URL.format(model=model)
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.2, "response_mime_type": "application/json"}}
    r = requests.post(url, params={"key": api_key}, json=body, timeout=60)
    r.raise_for_status()
    text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
    m = re.search(r"\[.*\]", text, re.S)
    return json.loads(m.group(0) if m else text)


def _keyword_score(resume: str, job: dict) -> dict:
    words = set(re.findall(r"[a-z]{3,}", resume.lower()))
    jtext = ((job.get("title") or "") + " " + (job.get("description") or "")).lower()
    jwords = set(re.findall(r"[a-z]{3,}", jtext))
    if not jwords:
        return {"score": 0, "reason": "no description to match"}
    overlap = len(words & jwords) / len(jwords)
    return {"score": min(99, int(overlap * 140)),
            "reason": "keyword-overlap estimate (no LLM key set)"}


def rank(jobs: list[dict], resume_text: str, model: str = DEFAULT_MODEL) -> list[dict]:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not jobs:
        return jobs
    if not resume_text:
        for j in jobs:
            j["fit"], j["why"] = None, "no resume provided"
        return jobs

    if not api_key:
        print("[info] no GEMINI_API_KEY — using keyword-overlap fallback")
        for j in jobs:
            s = _keyword_score(resume_text, j)
            j["fit"], j["why"] = s["score"], s["reason"]
        return _sorted(jobs)

    for start in range(0, len(jobs), BATCH):
        batch = jobs[start:start + BATCH]
        try:
            scores = _call_gemini(api_key, model, _prompt(resume_text, batch))
            by_i = {int(s["i"]): s for s in scores}
            for k, j in enumerate(batch):
                s = by_i.get(k, {})
                j["fit"] = s.get("score")
                j["why"] = s.get("reason", "")
        except Exception as e:
            print(f"[warn] Gemini batch failed ({e}); keyword fallback for this batch")
            for j in batch:
                s = _keyword_score(resume_text, j)
                j["fit"], j["why"] = s["score"], s["reason"]
        time.sleep(1)   # stay under 5 req/min free-tier RPM
    return _sorted(jobs)


def _sorted(jobs: list[dict]) -> list[dict]:
    # Keep newest-first as the list order; expose a fit-sorted view separately.
    return jobs
