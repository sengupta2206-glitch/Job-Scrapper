"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

type Req = { requirement: string; type: string; status: "met" | "partly" | "not"; evidence: string; blocking: boolean };
type Part = { label: string; detail: string; value: number; weight: number };
type BriefingData = {
  title: string; company: string; generated_at: string; error?: string;
  fit?: { available: boolean; reason?: string; requirements?: Req[]; add?: string[]; summary?: string };
  screening?: { available: boolean; reason?: string; score?: number; parts?: Part[]; formula?: string; blocking?: string[] };
  research?: { grounded: boolean; note?: string; sections: Record<string, string>;
    sources: { title: string; uri: string; excerpt?: string }[]; queries: string[] };
};
type JobRef = { title: string; company: string; url: string };

const RESEARCH: [string, string][] = [
  ["voices", "Employee voices"], ["salary", "Salary"], ["issues", "Issues employees report"],
  ["questions", "Interview questions reported"], ["selected", "What gets candidates selected"],
  ["rejected", "What gets candidates rejected"], ["before", "Before you apply"],
];
const STATUS = { met: ["Met", "good"], partly: ["Partly", "warn"], not: ["Not met", "bad"] } as const;

export default function Briefing({ slug, job, onClose }: { slug: string; job: JobRef; onClose: () => void }) {
  const [state, setState] = useState<"loading" | "building" | "ready" | "error">("loading");
  const [data, setData] = useState<BriefingData | null>(null);
  const [message, setMessage] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  const q = `slug=${encodeURIComponent(slug)}&url=${encodeURIComponent(job.url)}`;

  async function fetchOne(): Promise<BriefingData | null> {
    const r = await fetch(`/api/briefing?${q}`, { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    return j.status === "ready" ? j.briefing : null;
  }
  async function build(previous?: string) {
    setState("building"); setMessage("");
    try {
      const r = await fetch("/api/briefing", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, url: job.url }) });
      const j = await r.json().catch(() => ({ ok: false }));
      if (!j.ok) throw new Error("start");
      for (let i = 0; i < 45 && alive.current; i++) {
        await new Promise(res => setTimeout(res, 6000));
        const b = await fetchOne().catch(() => null);
        if (b && b.generated_at !== previous) { if (alive.current) { setData(b); setState("ready"); } return; }
      }
      throw new Error("timeout");
    } catch (e: any) {
      if (!alive.current) return;
      setMessage(e?.message === "timeout"
        ? "The briefing is taking longer than usual. Close this and open it again in a few minutes."
        : "The briefing could not be started. Check the GitHub token in Vercel, then try again.");
      setState(data ? "ready" : "error");
    }
  }

  useEffect(() => {
    alive.current = true;
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    (async () => {
      try {
        const b = await fetchOne();
        if (!alive.current) return;
        if (b) { setData(b); setState("ready"); } else build();
      } catch { if (alive.current) { setMessage("The briefing could not be loaded. Check your connection and try again."); setState("error"); } }
    })();
    return () => {
      alive.current = false;
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      previousFocus?.focus?.();
    };
  }, []);

  const s = data?.screening, fit = data?.fit, res = data?.research;

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="brief-title">
        <div className="modal-head">
          <div style={{ minWidth: 0 }}>
            <h2 id="brief-title">Briefing: {job.title}</h2>
            <div className="hint">{job.company}</div>
          </div>
          <button ref={closeRef} className="btn ghost icon" onClick={onClose} aria-label="Close briefing"><Icon name="close" /></button>
        </div>

        <div className="modal-body" aria-live="polite">
          {state === "loading" && <><div className="skeleton" style={{ height: 90 }} /><div className="skeleton" style={{ height: 160 }} /></>}

          {state === "building" && (
            <div className="notice info" role="status"><Icon name="search" className="spin" />
              <span><b>Researching this company and checking the posting against the resume.</b> This usually takes
              one to two minutes. You can leave this open; it appears here when ready and is saved for next time.</span></div>
          )}
          {message && <div className="notice error" role="alert"><Icon name="alert" /><span>{message}</span></div>}
          {state === "error" && <button className="btn primary" onClick={() => build()}>Try again</button>}

          {data?.error && <div className="notice error" role="alert"><Icon name="alert" /><span>{data.error}</span></div>}

          {data && s && (
            <section className="brief-sec">
              <h3>Screening estimate</h3>
              {s.available ? (
                <>
                  <div className="estimate">
                    <b>{s.score}%</b>
                    <span>screening match: how much of what this posting screens for is shown in the resume</span>
                  </div>
                  <ul className="calc">
                    {s.parts!.map(p => (
                      <li key={p.label}><span><b>{p.label}</b>: {p.value}% <span className="hint">({p.detail})</span></span>
                        <span className="hint">weight {p.weight}</span></li>
                    ))}
                  </ul>
                  <p className="hint">Calculation: {s.formula}</p>
                  {s.blocking && s.blocking.length > 0 && (
                    <div className="notice error"><Icon name="alert" /><span><b>Mandatory items the resume does not show:</b> {s.blocking.join("; ")}.
                      These can rule out an application whatever the score.</span></div>
                  )}
                  <p className="hint">This number is arithmetic on the checks listed below, not a prediction of an offer.
                    How many people applied and how strong they are is not public, so no honest tool can give that figure.</p>
                </>
              ) : <p className="hint">Not available. {s.reason}</p>}
            </section>
          )}

          {data && fit?.available && (
            <>
              <section className="brief-sec">
                <h3>Requirement by requirement</h3>
                {fit.summary && <p className="hint">{fit.summary}</p>}
                {fit.requirements!.map((r, i) => (
                  <div className="req" key={i}>
                    <span className={"tag " + STATUS[r.status][1]}>{STATUS[r.status][0]}</span>
                    <div>
                      <div>{r.requirement} <span className="hint">({r.type === "must" ? "required" : "preferred"})</span></div>
                      <div className="hint">{r.evidence ? `Resume: “${r.evidence}”` : "Nothing in the resume shows this."}</div>
                    </div>
                  </div>
                ))}
              </section>
              {fit.add && fit.add.length > 0 && (
                <section className="brief-sec">
                  <h3>What to add before applying</h3>
                  <ul className="plain">{fit.add.map((a, i) => <li key={i}>{a}</li>)}</ul>
                </section>
              )}
            </>
          )}

          {data && res && (
            <>
              {!res.grounded && <div className="notice"><Icon name="alert" /><span>{res.note || "No public sources were found for this company."}</span></div>}
              {res.grounded && res.note && <p className="hint">{res.note}</p>}
              {RESEARCH.map(([key, label]) => (
                <section className="brief-sec" key={key}>
                  <h3>{label}</h3>
                  <p className={"research" + ((res.sections[key] || "Not found").trim() === "Not found" ? " hint" : "")}>
                    {(res.sections[key] || "Not found").trim() === "Not found"
                      ? "Not found. No public report about this company covers this."
                      : res.sections[key]}
                  </p>
                </section>
              ))}
              {res.sources.length > 0 && (
                <section className="brief-sec">
                  <h3>Sources</h3>
                  <ul className="plain">
                    {res.sources.map((x, i) => <li key={i}><a href={x.uri} target="_blank" rel="noopener noreferrer">{x.title}</a>
                      {x.excerpt && <div className="hint">Excerpt used: “{x.excerpt}”</div>}</li>)}
                  </ul>
                  {res.queries.length > 0 && (
                    <p className="hint">Searches run: {res.queries.map((t, i) => (
                      <span key={i}>{i > 0 && ", "}<a href={`https://www.google.com/search?q=${encodeURIComponent(t)}`} target="_blank" rel="noopener noreferrer">{t}</a></span>
                    ))}</p>
                  )}
                </section>
              )}
            </>
          )}
        </div>

        <div className="modal-foot">
          <span className="hint">{data ? `Prepared ${new Date(data.generated_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : ""}</span>
          <span className="spacer" />
          {state === "ready" && <button className="btn ghost" onClick={() => build(data?.generated_at)}><Icon name="refresh" />Update</button>}
          <a className="btn primary" href={job.url} target="_blank" rel="noopener noreferrer">View job<Icon name="external" /></a>
        </div>
      </div>
    </div>
  );
}
