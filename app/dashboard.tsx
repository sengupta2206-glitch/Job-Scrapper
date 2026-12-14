"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Job = {
  title: string; company: string; location: string; date_posted: string;
  is_remote?: boolean; url: string; email?: string; source?: string;
  salary?: string; fit?: number | null; why?: string;
};
type Profile = { profile: string; count: number; jobs_newest_first: Job[]; stale?: boolean };

function fitColor(f: number | null | undefined) {
  if (f == null) return "var(--card2)";
  if (f >= 75) return "rgba(46,204,113,.18)";
  if (f >= 50) return "rgba(241,196,15,.18)";
  return "rgba(231,76,60,.18)";
}
function fitText(f: number | null | undefined) {
  if (f == null) return "var(--mut)";
  if (f >= 75) return "var(--good)";
  if (f >= 50) return "var(--mid)";
  return "var(--low)";
}

export default function Dashboard() {
  const [data, setData] = useState<Record<string, Profile>>({});
  const [updated, setUpdated] = useState("Loading…");
  const [active, setActive] = useState<string>("");
  const [sort, setSort] = useState("date");
  const [running, setRunning] = useState(false);
  const router = useRouter();

  async function load() {
    const r = await fetch("/api/results", { cache: "no-store" });
    if (r.status === 401) { router.push("/login"); return; }
    const j = await r.json();
    setData(j.data || {});
    const keys = Object.keys(j.data || {});
    if (keys.length && !active) setActive(keys[0]);
    setUpdated(j.generated_at ? "Updated " + j.generated_at.slice(0, 16).replace("T", " ") + " UTC" : "No results yet");
  }
  useEffect(() => { load(); }, []);

  async function runNow() {
    setRunning(true);
    await fetch("/api/run", { method: "POST" });
    setTimeout(() => setRunning(false), 2000);
  }

  const keys = Object.keys(data);
  const r = data[active];
  let jobs = r ? [...r.jobs_newest_first] : [];
  if (sort === "fit") jobs.sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1));

  return (
    <>
      <header>
        <div>
          <h1>Job Scrapper</h1>
          <div className="sub">{updated}</div>
        </div>
        <span className="spacer" />
        <button className="btn ghost" onClick={runNow} disabled={running}>
          {running ? "Searching…" : "↻ Refresh now"}
        </button>
        <a className="btn" href="/settings">⚙ Manage</a>
      </header>
      <main>
        <div className="row" style={{ marginBottom: 12 }}>
          {keys.map(k => (
            <span key={k} className={"pill" + (k === active ? " active" : "")}
              onClick={() => setActive(k)}>
              {data[k].profile} ({data[k].count})
            </span>
          ))}
          <span className="spacer" />
          <select style={{ width: "auto" }} value={sort} onChange={e => setSort(e.target.value)}>
            <option value="date">Newest first</option>
            <option value="fit">Best fit first</option>
          </select>
        </div>

        {!keys.length && <div className="empty">No results yet. Add a profile in Manage, then Refresh now.</div>}
        {r?.stale && <div className="banner">⚠ Showing last good results — the latest run was blocked by the boards.</div>}

        {jobs.map((j, i) => {
          const fit = typeof j.fit === "number" ? j.fit : null;
          return (
            <div className="card" key={i}>
              <div className="top">
                <div>
                  <p className="title">{j.title || "Untitled role"}</p>
                  <div className="co">{j.company} {j.location ? "· " + j.location : ""}</div>
                </div>
                <div className="fit" style={{ background: fitColor(fit), color: fitText(fit) }}>
                  {fit == null ? "—" : fit}<small>{fit == null ? "FIT" : "% FIT"}</small>
                </div>
              </div>
              <div className={"why" + (fit == null ? " na" : "")}>
                {j.why || "Add a resume to this profile to get a fit score."}
              </div>
              <div className="meta">
                {j.date_posted && <span>🗓 {j.date_posted.slice(0, 10)}</span>}
                {j.source && <span>via {j.source}</span>}
                {j.salary && <span>{j.salary}</span>}
                {j.is_remote && <span>🌍 remote</span>}
              </div>
              <div className="row">
                {j.url && <a className="btn" href={j.url} target="_blank" rel="noopener">Open job →</a>}
                {j.email && <span className="tag">✉ {j.email}</span>}
              </div>
            </div>
          );
        })}
      </main>
    </>
  );
}
