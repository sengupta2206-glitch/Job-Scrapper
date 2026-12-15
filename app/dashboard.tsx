"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";
import Briefing from "./briefing";

type Job = {
  title: string; company: string; location: string; date_posted: string;
  is_remote?: boolean; url: string; email?: string; source?: string; salary?: string;
  fit?: number | null; why?: string; skills?: number; level?: number; domain?: number;
  work_mode?: string; country?: string; status?: string; note?: string;
  ats?: number | null; ats_missing?: string[];
};
type Rejected = { title: string; company: string; location?: string; url: string; reason: string };
type Profile = {
  profile: string; count: number; jobs_newest_first: Job[]; rejected?: Rejected[]; exclusions_applied?: string[];
  stats?: { eligible: number; unclear: number; pending: number; filtered_out: number };
  resume?: string; resume_readable?: boolean | null;
};
type Region = "uae" | "remote" | "india" | "global" | "others";

const REGIONS: { id: Region; label: string; icon: string }[] = [
  { id: "uae", label: "UAE", icon: "home" },
  { id: "remote", label: "Remote", icon: "wifi" },
  { id: "india", label: "India", icon: "pin" },
  { id: "global", label: "Global", icon: "globe" },
  { id: "others", label: "Others", icon: "more" },
];
const WINDOWS = [
  { days: 1, label: "24 hours" }, { days: 3, label: "3 days" }, { days: 7, label: "1 week" },
  { days: 14, label: "2 weeks" }, { days: 30, label: "30 days" },
];
const UAE = /(^|[^a-z])(united arab emirates|uae|u\.a\.e|dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah|al ain)([^a-z]|$)/i;
const INDIA = /(^|[^a-z])(india|bengaluru|bangalore|mumbai|delhi|gurugram|gurgaon|hyderabad|pune|chennai|noida|kolkata|ahmedabad)([^a-z]|$)/i;
const WORLD = /anywhere|worldwide|global|international|emea|apac|middle east/i;

function regionsOf(j: Job): Region[] {
  const where = `${j.country || ""} ${j.location || ""}`;
  const uae = UAE.test(where), india = INDIA.test(where);
  const remote = j.work_mode === "remote" || ((!j.work_mode || j.work_mode === "unknown") && !!j.is_remote);
  const global = remote && !uae && !india && (!j.country || WORLD.test(where));
  const out: Region[] = [];
  if (uae) out.push("uae");
  if (remote) out.push("remote");
  if (india) out.push("india");
  if (global) out.push("global");
  if (!uae && !india && !global) out.push("others");
  return out;
}
function daysAgo(d?: string): number | null {
  if (!d) return null;
  const t = Date.parse(String(d).slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}
function ago(d?: string) {
  const n = daysAgo(d);
  if (n == null) return "";
  return n === 0 ? "Today" : n === 1 ? "Yesterday" : `${n} days ago`;
}
function money(v?: string) {
  if (!v) return "";
  const t = v.replace(/(\d)\.0\b/g, "$1");
  const m = t.match(/^(.*?)([\d.]+)-([\d.]+)$/);
  return m && m[2] === m[3] ? `${m[1]}${m[2]}` : t;
}
function tone(f: number) {
  if (f >= 80) return { color: "var(--good)", label: "Strong" };
  if (f >= 65) return { color: "var(--mid)", label: "Good" };
  return { color: "var(--low)", label: "Fair" };
}
const read = <T,>(k: string, fallback: T): T => {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; }
};
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

function Ring({ fit }: { fit: number }) {
  const t = tone(fit), c = 2 * Math.PI * 26;
  return (
    <div className="ring" role="img" aria-label={`${fit}% fit, ${t.label} match`}>
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <circle className="track" cx="30" cy="30" r="26" fill="none" strokeWidth="6" />
        <circle cx="30" cy="30" r="26" fill="none" strokeWidth="6" strokeLinecap="round"
          stroke={t.color} strokeDasharray={`${(fit / 100) * c} ${c}`} />
      </svg>
      <div className="num"><span>{fit}%<small>{t.label}</small></span></div>
    </div>
  );
}
function Bar({ label, value }: { label: string; value?: number }) {
  if (typeof value !== "number") return null;
  return (
    <div className="bar">
      <span><span>{label}</span><span>{value}</span></span>
      <i><b style={{ width: `${value}%` }} /></i>
    </div>
  );
}

export default function Dashboard() {
  const [data, setData] = useState<Record<string, Profile>>({});
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [updated, setUpdated] = useState("");
  const [active, setActive] = useState("");
  const [briefJob, setBriefJob] = useState<{ title: string; company: string; url: string } | null>(null);
  const [regions, setRegions] = useState<Region[]>(["uae", "remote"]);
  const [days, setDays] = useState(30);
  const [sort, setSort] = useState("fit");
  const [minFit, setMinFit] = useState(0);
  const [confirmedOnly, setConfirmedOnly] = useState(false);
  const [searching, setSearching] = useState(false);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const router = useRouter();

  async function load() {
    setState(s => (s === "ready" ? s : "loading"));
    try {
      const r = await fetch("/api/results", { cache: "no-store" });
      if (r.status === 401) { router.push("/login"); return; }
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      setData(j.data || {});
      const keys = Object.keys(j.data || {});
      setActive(a => (a && keys.includes(a)) ? a : (keys.includes(read("js.profile", "")) ? read("js.profile", "") : keys[0] || ""));
      setUpdated(j.generated_at ? new Date(j.generated_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");
      setState("ready");
    } catch { setState("error"); }
  }
  useEffect(() => {
    setRegions(read<Region[]>("js.regions", ["uae", "remote"]));
    setDays(read("js.days", 30));
    setSort(read("js.sort", "fit"));
    setMinFit(read("js.minFit", 0));
    load();
    // A reopened or restored tab must not keep showing the list it loaded earlier.
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState === "visible" && Date.now() - last > 15000) { last = Date.now(); load(); }
    };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) { last = Date.now(); load(); } };
    // While a search is running, say so; when it finishes, load the new list without being asked.
    let wasRunning = false, expectUntil = 0;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch("/api/run", { cache: "no-store" });
        if (!r.ok) return;
        const j = await r.json();
        if (j.running) { wasRunning = true; setRunning(true); }
        else {
          if (wasRunning) { wasRunning = false; last = Date.now(); await load(); setNote(null); }
          if (Date.now() > expectUntil) setRunning(false);
        }
      } catch { /* try again on the next tick */ }
    };
    const onStarted = () => { expectUntil = Date.now() + 90000; setRunning(true); };
    window.addEventListener("js:search-started", onStarted);
    poll();
    const timer = window.setInterval(poll, 20000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("js:search-started", onStarted);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  function toggleRegion(id: Region) {
    setRegions(cur => {
      const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
      write("js.regions", next);
      return next;
    });
  }
  async function searchNow() {
    setSearching(true);
    setNote({ kind: "info", text: "Starting a new search…" });
    try {
      const r = await fetch("/api/run", { method: "POST" });
      const j = await r.json().catch(() => ({ ok: false }));
      if (j.ok) { window.dispatchEvent(new Event("js:search-started")); setNote(null); }
      else setNote({ kind: "error", text: "The search could not be started. Check the GitHub token in Vercel, then try again." });
    } catch {
      setNote({ kind: "error", text: "The search could not be started. Check your connection and try again." });
    }
    setSearching(false);
  }

  const keys = Object.keys(data);
  const p = data[active];
  const { scored, pending } = useMemo(() => {
    const all = p ? p.jobs_newest_first : [];
    return {
      scored: all.filter(j => typeof j.fit === "number").map(j => ({ j, tags: regionsOf(j), age: daysAgo(j.date_posted) })),
      pending: all.filter(j => typeof j.fit !== "number"),
    };
  }, [p]);

  const inWindow = scored.filter(x => (x.age == null ? days >= 30 : x.age <= days));
  const counts = Object.fromEntries(REGIONS.map(r => [r.id, inWindow.filter(x => x.tags.includes(r.id)).length])) as Record<Region, number>;
  const shown = inWindow
    .filter(x => x.tags.some(t => regions.includes(t)))
    .filter(x => (x.j.fit as number) >= minFit && !(confirmedOnly && x.j.status === "unclear"))
    .sort((a, b) => sort === "fit" ? (b.j.fit as number) - (a.j.fit as number)
      : sort === "ats" ? (b.j.ats ?? -1) - (a.j.ats ?? -1)
      : String(b.j.date_posted || "").localeCompare(String(a.j.date_posted || "")));
  const s = p?.stats;

  return (
    <>
      <header className="topbar">
        <a className="brand" href="/">
          <span className="logo"><Icon name="target" /></span>
          <div style={{ minWidth: 0 }}>
            <h1>Job Scrapper</h1>
            <div className="sub">{updated ? `Last search ${updated}` : "Private job search"}</div>
          </div>
        </a>
        <span className="spacer" />
        <button className="btn ghost icon" onClick={load} aria-label="Reload results">
          <Icon name="refresh" />
        </button>
        <button className="btn accent" onClick={searchNow} disabled={searching}>
          <Icon name="search" className={searching ? "spin" : ""} />
          <span>Search<span className="label-wide"> now</span></span>
        </button>
        <a className="btn ghost" href="/settings" aria-label="Manage profiles">
          <Icon name="settings" /><span className="label-wide">Manage</span>
        </a>
      </header>

      <div className="shell">
        <aside className="side">
          <h2>Profiles</h2>
          <nav className="profiles" aria-label="Profiles">
            {keys.map(k => (
              <button key={k} className="profile" aria-current={k === active}
                onClick={() => { setActive(k); write("js.profile", k); }}>
                <span>{data[k].profile}</span><span className="count">{data[k].count}</span>
              </button>
            ))}
            {state === "ready" && !keys.length && <span className="hint">No profiles yet</span>}
          </nav>
        </aside>

        <main className="list" style={{ alignContent: "start" }}>
          <div aria-live="polite">
            {running && (
              <div className="notice info" role="status"><Icon name="search" className="spin" />
                <span><b>A fresh search is running.</b> It checks every board and scores each job against the resume, which takes about 5 to 8 minutes. This list updates by itself when it finishes.</span></div>
            )}
            {p && p.exclusions_applied && p.exclusions_applied.length > 0 && (
              <p className="hint">Hidden right now: any job whose title contains {p.exclusions_applied.join(", ")}.</p>
            )}
            {note && (
              <div className={"notice " + note.kind} role={note.kind === "error" ? "alert" : "status"}>
                <Icon name={note.kind === "error" ? "alert" : "check"} /><span>{note.text}</span>
              </div>
            )}
          </div>

          {state === "loading" && <><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></>}

          {state === "error" && (
            <div className="empty" role="alert">
              <b>Results could not be loaded</b>
              Check your connection, then try again.
              <div style={{ marginTop: 12 }}><button className="btn primary" onClick={load}><Icon name="refresh" />Try again</button></div>
            </div>
          )}

          {state === "ready" && !keys.length && (
            <div className="empty">
              <b>No searches yet</b>
              Create a profile for a candidate, add a resume, then run a search.
              <div style={{ marginTop: 12 }}><a className="btn primary" href="/settings"><Icon name="plus" />Create a profile</a></div>
            </div>
          )}

          {state === "ready" && p && (
            <>
              <section className="panel filters" aria-label="Filters">
                <div>
                  <div className="section-title" id="f-region">Where</div>
                  <div className="filter-row" role="group" aria-labelledby="f-region">
                    {REGIONS.map(r => (
                      <button key={r.id} className="chip" aria-pressed={regions.includes(r.id)}
                        onClick={() => toggleRegion(r.id)}>
                        <Icon name={r.icon} />{r.label}<span className="n">{counts[r.id]}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="section-title" id="f-when">Posted within</div>
                  <div className="segmented" role="group" aria-labelledby="f-when">
                    {WINDOWS.map(w => (
                      <button key={w.days} aria-pressed={days === w.days}
                        onClick={() => { setDays(w.days); write("js.days", w.days); }}>{w.label}</button>
                    ))}
                  </div>
                </div>
                <div className="filter-row">
                  <label className="field"><span>Sort by</span>
                    <select value={sort} onChange={e => { setSort(e.target.value); write("js.sort", e.target.value); }}>
                      <option value="fit">Best fit</option>
                      <option value="ats">Best ATS match</option>
                      <option value="date">Newest</option>
                    </select>
                  </label>
                  <label className="field"><span>Minimum fit</span>
                    <select value={minFit} onChange={e => { setMinFit(Number(e.target.value)); write("js.minFit", Number(e.target.value)); }}>
                      <option value={0}>Any</option>
                      <option value={60}>60%+</option>
                      <option value={70}>70%+</option>
                      <option value={80}>80%+</option>
                      <option value={90}>90%+</option>
                    </select>
                  </label>
                  <label className="check" style={{ alignSelf: "end" }}>
                    <input type="checkbox" checked={confirmedOnly} onChange={e => setConfirmedOnly(e.target.checked)} />
                    Only jobs confirmed open to this candidate
                  </label>
                </div>
              </section>

              {p.resume_readable === false && (
                <div className="notice error" role="alert"><Icon name="alert" />
                  <span><b>This resume cannot be read by a standard parser.</b> Its text is saved as shapes, so most
                  applicant tracking systems will see it as blank. Export a text-based PDF and upload it in Manage.</span></div>
              )}
              {p.resume_readable == null && (
                <div className="notice"><Icon name="alert" /><span>No resume on this profile yet, so jobs are not scored. Add one in Manage.</span></div>
              )}

              <section className="kpis" aria-label="Summary">
                <div className="kpi"><b>{shown.length}</b><span>shown of {scored.length} matches</span></div>
                <div className="kpi"><b>{s?.eligible ?? 0}</b><span>open to this candidate</span></div>
                <div className="kpi"><b>{s?.unclear ?? 0}</b><span>need an eligibility check</span></div>
                <div className="kpi"><b>{s?.filtered_out ?? 0}</b><span>filtered out</span></div>
              </section>

              {!scored.length && !pending.length && (
                <div className="empty"><b>No matching jobs yet</b>The last search found nothing that passes this profile&apos;s rules. Try Search now, or widen the job titles in Manage.</div>
              )}
              {scored.length > 0 && !shown.length && (
                <div className="empty"><b>Nothing matches these filters</b>
                  {regions.length === 0 ? "Select at least one place above." : "Try a longer time window, more places, or a lower minimum fit."}
                </div>
              )}

              {shown.map(({ j, tags }) => (
                <article className="job" key={j.url}>
                  <div className="job-head">
                    <div style={{ minWidth: 0 }}>
                      <h3>{j.title || "Untitled role"}</h3>
                      <div className="org">{[j.company, j.location].filter(Boolean).join(" · ")}</div>
                    </div>
                    <Ring fit={j.fit as number} />
                  </div>
                  <div className="tags">
                    {j.status === "unclear"
                      ? <span className="tag warn"><Icon name="alert" />Check eligibility</span>
                      : <span className="tag good"><Icon name="check" />Open to candidate</span>}
                    {j.work_mode && j.work_mode !== "unknown" && <span className="tag" style={{ textTransform: "capitalize" }}>{j.work_mode}</span>}
                    {tags.includes("global") && <span className="tag"><Icon name="globe" />Worldwide</span>}
                    {ago(j.date_posted) && <span className="tag"><Icon name="calendar" />{ago(j.date_posted)}</span>}
                    {j.salary && <span className="tag">{money(j.salary)}</span>}
                    {j.source && <span className="tag">via {j.source}</span>}
                  </div>
                  {j.why && <p className="reason">{j.why}</p>}
                  <div className="bars">
                    <Bar label="Skills" value={j.skills} />
                    <Bar label="Level" value={j.level} />
                    <Bar label="Domain" value={j.domain} />
                  </div>
                  <div className="ats">
                    {typeof j.ats === "number" ? (
                      <>
                        <div className="bar">
                          <span><span>ATS keyword match</span><span>{j.ats}%</span></span>
                          <i><b style={{ width: `${j.ats}%`, background: j.ats >= 70 ? "var(--good)" : j.ats >= 45 ? "var(--mid)" : "var(--low)" }} /></i>
                        </div>
                        {j.ats_missing && j.ats_missing.length > 0
                          ? <p className="hint">Not found in the resume: {j.ats_missing.join(", ")}</p>
                          : <p className="hint">Every keyword the posting scans for appears in the resume.</p>}
                      </>
                    ) : <p className="hint">ATS keyword match: not available, the board gave no job description.</p>}
                  </div>
                  {j.status === "unclear" && (
                    <div className="notice"><Icon name="alert" /><span>{j.note}. Confirm on the posting before applying.</span></div>
                  )}
                  <div className="job-foot">
                    <span className="tags">
                      {j.email && <a className="tag" href={`mailto:${j.email}`}><Icon name="mail" />{j.email}</a>}
                    </span>
                    <button type="button" className="btn ghost brief-btn" onClick={() => setBriefJob({ title: j.title, company: j.company, url: j.url })}>
                      <Icon name="brief" />Company briefing
                    </button>
                    <a className="btn primary" href={j.url} target="_blank" rel="noopener noreferrer">
                      View job<Icon name="external" /><span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </div>
                </article>
              ))}

              {pending.length > 0 && (
                <details className="panel">
                  <summary>{pending.length} found, waiting to be scored</summary>
                  <p className="hint" style={{ marginTop: 8 }}>{pending[0].why}</p>
                  {pending.map(j => (
                    <div className="row-item" key={j.url}>
                      <a href={j.url} target="_blank" rel="noopener noreferrer">{j.title}</a>
                      <div className="why">{[j.company, j.location].filter(Boolean).join(" · ")}</div>
                    </div>
                  ))}
                </details>
              )}

              {p.rejected && p.rejected.length > 0 && (
                <details className="panel">
                  <summary>{p.rejected.length} filtered out, with the reason for each</summary>
                  {[...p.rejected].reverse().slice(0, 150).map((r, i) => (
                    <div className="row-item" key={r.url || i}>
                      <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a>
                      <div className="why">{[r.company, r.location].filter(Boolean).join(" · ")}</div>
                      <div className="why">{r.reason}</div>
                    </div>
                  ))}
                </details>
              )}
            </>
          )}
        </main>
      </div>
      {briefJob && <Briefing key={briefJob.url} slug={active} job={briefJob} onClose={() => setBriefJob(null)} />}
    </>
  );
}
