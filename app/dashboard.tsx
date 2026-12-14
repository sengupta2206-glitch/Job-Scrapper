"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Job = {
  title: string; company: string; location: string; date_posted: string;
  is_remote?: boolean; url: string; email?: string; source?: string; salary?: string;
  fit?: number | null; why?: string; skills?: number; level?: number; domain?: number;
  work_mode?: string; country?: string; status?: string; note?: string; elig?: string;
};
type Rejected = { title: string; company: string; location?: string; url: string; source?: string; reason: string };
type Profile = {
  profile: string; count: number; jobs_newest_first: Job[]; rejected?: Rejected[];
  stats?: { eligible: number; unclear: number; pending: number; filtered_out: number; sources: Record<string, number> };
};

function tone(f: number | null) {
  if (f == null) return { bg: "var(--card2)", fg: "var(--mut)" };
  if (f >= 75) return { bg: "rgba(46,204,113,.18)", fg: "var(--good)" };
  if (f >= 55) return { bg: "rgba(241,196,15,.18)", fg: "var(--mid)" };
  return { bg: "rgba(231,76,60,.18)", fg: "var(--low)" };
}

export default function Dashboard() {
  const [data, setData] = useState<Record<string, Profile>>({});
  const [updated, setUpdated] = useState("Loading…");
  const [active, setActive] = useState("");
  const [sort, setSort] = useState("fit");
  const [minFit, setMinFit] = useState(0);
  const [hideUnclear, setHideUnclear] = useState(false);
  const [note, setNote] = useState("");
  const router = useRouter();

  async function load() {
    try {
      const r = await fetch("/api/results", { cache: "no-store" });
      if (r.status === 401) { router.push("/login"); return; }
      if (!r.ok) throw new Error("server " + r.status);
      const j = await r.json();
      setData(j.data || {});
      const keys = Object.keys(j.data || {});
      setActive(a => (a && keys.includes(a)) ? a : (keys[0] || ""));
      setUpdated(j.generated_at ? "Last search " + j.generated_at.slice(0, 16).replace("T", " ") + " UTC" : "No search has run yet");
    } catch (e) {
      setUpdated("Could not load results — tap Reload");
    }
  }
  useEffect(() => { load(); }, []);

  async function runNow() {
    setNote("Starting search…");
    const r = await fetch("/api/run", { method: "POST" });
    const j = await r.json().catch(() => ({ ok: false }));
    setNote(j.ok
      ? "Search started. It takes 5–10 minutes (many boards + scoring). Tap Reload after that."
      : "Could not start the search — check the GitHub token.");
  }

  const keys = Object.keys(data);
  const p = data[active];
  const all = p ? p.jobs_newest_first : [];
  const scored = all.filter(j => typeof j.fit === "number");
  const pending = all.filter(j => typeof j.fit !== "number");
  let jobs = scored.filter(j => (j.fit as number) >= minFit && !(hideUnclear && j.status === "unclear"));
  jobs = [...jobs].sort((a, b) => sort === "fit"
    ? (b.fit as number) - (a.fit as number)
    : String(b.date_posted || "").localeCompare(String(a.date_posted || "")));
  const s = p?.stats;

  return (
    <>
      <header>
        <div>
          <h1>Job Scrapper</h1>
          <div className="sub">{updated}</div>
        </div>
        <span className="spacer" />
        <button className="btn ghost" onClick={load}>Reload</button>
        <button className="btn ghost" onClick={runNow}>↻ Search now</button>
        <a className="btn" href="/settings">⚙ Manage</a>
      </header>
      <main>
        {note && <div className="banner">{note}</div>}
        <div className="row" style={{ marginBottom: 10 }}>
          {keys.map(k => (
            <span key={k} className={"pill" + (k === active ? " active" : "")} onClick={() => setActive(k)}>
              {data[k].profile} ({data[k].count})
            </span>
          ))}
        </div>

        {p && (
          <div className="row" style={{ marginBottom: 12 }}>
            <select style={{ width: "auto" }} value={sort} onChange={e => setSort(e.target.value)}>
              <option value="fit">Best fit first</option>
              <option value="date">Newest first</option>
            </select>
            <select style={{ width: "auto" }} value={minFit} onChange={e => setMinFit(Number(e.target.value))}>
              <option value={0}>Any fit</option>
              <option value={50}>50%+</option>
              <option value={60}>60%+</option>
              <option value={70}>70%+</option>
              <option value={80}>80%+</option>
            </select>
            <label style={{ display: "flex", alignItems: "center", gap: 6, margin: 0 }}>
              <input type="checkbox" style={{ width: "auto" }} checked={hideUnclear}
                onChange={e => setHideUnclear(e.target.checked)} /> Only confirmed-open jobs
            </label>
          </div>
        )}

        {s && (
          <div className="sub" style={{ marginBottom: 12 }}>
            {s.eligible} open to this candidate · {s.unclear} remote with eligibility not stated ·{" "}
            {s.filtered_out} filtered out · {s.pending} waiting to be scored
            {Object.keys(s.sources || {}).length > 0 &&
              <> · from {Object.entries(s.sources).map(([k, v]) => `${k} ${v}`).join(", ")}</>}
          </div>
        )}

        {!keys.length && <div className="empty">No results yet. Add a profile in Manage, then Search now.</div>}
        {p && !jobs.length && scored.length > 0 && <div className="empty">No jobs match these filters.</div>}
        {p && !all.length && <div className="empty">The last search found no jobs that pass this profile&apos;s rules.</div>}

        {jobs.map((j, i) => {
          const t = tone(j.fit as number);
          return (
            <div className="card" key={j.url || i}>
              <div className="top">
                <div>
                  <p className="title">{j.title || "Untitled role"}</p>
                  <div className="co">{j.company} {j.location ? "· " + j.location : ""}</div>
                </div>
                <div className="fit" style={{ background: t.bg, color: t.fg }}>
                  {j.fit}<small>% FIT</small>
                </div>
              </div>
              <div className="why">{j.why}</div>
              {j.status === "unclear" &&
                <div className="banner" style={{ marginTop: 8, marginBottom: 0 }}>⚠ {j.note} — check before applying.</div>}
              <div className="meta">
                {typeof j.skills === "number" && <span>skills {j.skills} · level {j.level} · domain {j.domain}</span>}
                {j.work_mode && j.work_mode !== "unknown" && <span>{j.work_mode}</span>}
                {j.date_posted && <span>🗓 {String(j.date_posted).slice(0, 10)}</span>}
                {j.source && <span>via {j.source}</span>}
                {j.salary && <span>{j.salary}</span>}
              </div>
              <div className="row">
                {j.url && <a className="btn" href={j.url} target="_blank" rel="noopener">Open job →</a>}
                {j.email && <span className="tag">✉ {j.email}</span>}
              </div>
            </div>
          );
        })}

        {pending.length > 0 && (
          <details className="card">
            <summary>{pending.length} found but not scored yet</summary>
            <div className="sub" style={{ margin: "8px 0" }}>{pending[0].why}</div>
            {pending.map((j, i) => (
              <div className="meta" key={j.url || i}>
                <a href={j.url} target="_blank" rel="noopener">{j.title}</a>
                <span>{j.company}</span><span>{j.location}</span>
              </div>
            ))}
          </details>
        )}

        {p?.rejected && p.rejected.length > 0 && (
          <details className="card">
            <summary>{p.rejected.length} filtered out — see why</summary>
            {[...p.rejected].reverse().slice(0, 150).map((r, i) => (
              <div key={r.url || i} style={{ marginTop: 10 }}>
                <a href={r.url} target="_blank" rel="noopener">{r.title}</a>
                <span className="sub"> · {r.company} · {r.location}</span>
                <div className="sub">✕ {r.reason}</div>
              </div>
            ))}
          </details>
        )}
      </main>
    </>
  );
}
