"use client";
import { useEffect, useState } from "react";
import { Icon } from "../icons";

type Profile = {
  slug: string; name: string; keywords: string; exclusions: string[];
  home_country: string; work_rights: string[]; exclude_countries: string[];
  remote: boolean; job_type: string | null; freshness: string; limit: number; resume: string;
};

const BLANK: Profile = {
  slug: "", name: "", keywords: "", exclusions: [],
  home_country: "United Arab Emirates", work_rights: ["United Arab Emirates"],
  exclude_countries: [], remote: false, job_type: null, freshness: "30d", limit: 50, resume: "",
};

const csv = (v: string[] | string | undefined) => Array.isArray(v) ? v.join(", ") : (v || "");
const list = (v: string) => v.split(",").map(s => s.trimStart()).filter((s, i, a) => s !== "" || i === a.length - 1);
const clean = (v: string[]) => v.map(s => s.trim()).filter(Boolean);

export default function Settings() {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [resumes, setResumes] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState("");

  async function load() {
    try {
      const r = await fetch("/api/profiles", { cache: "no-store" });
      const j = await r.json();
      setProfiles(j.profiles || []);
    } catch { setProfiles([]); setMsg({ kind: "error", text: "Profiles could not be loaded. Reload the page to try again." }); }
  }
  useEffect(() => { load(); }, []);

  async function loadResumes(slug: string) {
    if (!slug) { setResumes([]); return; }
    const r = await fetch(`/api/resumes?slug=${slug}`, { cache: "no-store" });
    const j = await r.json();
    setResumes(j.resumes || []);
  }

  function edit(p: Profile | null) {
    const prof = p ? { ...BLANK, ...p } : { ...BLANK };
    setEditing(prof); loadResumes(prof.slug); setMsg(null); setNameError("");
  }

  async function save() {
    if (!editing) return;
    if (!editing.name.trim()) { setNameError("Give this profile a name, for example the candidate or role."); return; }
    setBusy(true); setMsg({ kind: "info", text: "Saving…" });
    const body = { ...editing, exclusions: clean(editing.exclusions), work_rights: clean(editing.work_rights),
      exclude_countries: clean(editing.exclude_countries) };
    try {
      const r = await fetch("/api/profiles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      // A changed profile means the list is out of date: rebuild it now rather than at the next daily run.
      const started = await fetch("/api/run", { method: "POST" }).then(x => x.json()).then(x => !!x.ok).catch(() => false);
      setMsg(started
        ? { kind: "info", text: "Saved. Excluded words are removed from the list immediately, and a fresh search has started to find new jobs under the new rules (about 5 to 8 minutes). The results page updates by itself." }
        : { kind: "error", text: "Saved, but the fresh search could not be started. Open the results page and press Search now." });
      await load(); setEditing({ ...body, slug: j.slug }); loadResumes(j.slug);
    } catch { setMsg({ kind: "error", text: "The profile could not be saved. Check the GitHub token in Vercel and try again." }); }
    setBusy(false);
  }

  async function remove(slug: string) {
    if (!confirm("Delete this profile and stop searching for it?")) return;
    await fetch(`/api/profiles?slug=${slug}`, { method: "DELETE" });
    setEditing(null); load();
  }

  async function uploadResume(e: React.ChangeEvent<HTMLInputElement>) {
    if (!editing?.slug) return;
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("slug", editing.slug); fd.append("file", file);
    setBusy(true); setMsg({ kind: "info", text: "Uploading resume…" });
    try {
      const r = await fetch("/api/resumes", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "failed");
      setMsg({ kind: "info", text: "Resume added. Jobs are re-scored against it on the next search." });
      const path = `${editing.slug}/${j.name}`;
      setEditing(prev => (prev && !prev.resume) ? { ...prev, resume: path } : prev);
      loadResumes(editing.slug);
    } catch (err: any) {
      setMsg({ kind: "error", text: err?.message?.includes("Max") ? err.message : "The resume could not be uploaded. Try again." });
    }
    setBusy(false); e.target.value = "";
  }

  async function deleteResume(name: string) {
    if (!editing) return;
    await fetch(`/api/resumes?slug=${editing.slug}&name=${encodeURIComponent(name)}`, { method: "DELETE" });
    if (editing.resume === `${editing.slug}/${name}`) setEditing({ ...editing, resume: "" });
    loadResumes(editing.slug);
  }

  const E = editing;
  const set = (k: keyof Profile, v: any) => setEditing({ ...(E as Profile), [k]: v });

  return (
    <>
      <header className="topbar">
        <a className="btn ghost icon" href="/" aria-label="Back to results"><Icon name="back" /></a>
        <div className="brand"><div><h1>{E ? (E.slug ? "Edit profile" : "New profile") : "Manage profiles"}</h1>
          <div className="sub">One profile per candidate or job hunt</div></div></div>
        <span className="spacer" />
        {!E && <button className="btn primary" onClick={() => edit(null)}><Icon name="plus" />New<span className="label-wide"> profile</span></button>}
      </header>

      <main className="page">
        <div aria-live="polite">
          {msg && <div className={"notice " + msg.kind} role={msg.kind === "error" ? "alert" : "status"}>
            <Icon name={msg.kind === "error" ? "alert" : "check"} /><span>{msg.text}</span></div>}
        </div>

        {!E && profiles === null && <><div className="skeleton" style={{ height: 88 }} /><div className="skeleton" style={{ height: 88 }} /></>}
        {!E && profiles && profiles.length === 0 && (
          <div className="empty"><b>No profiles yet</b>Create one to start searching for a candidate.</div>
        )}
        {!E && profiles && profiles.map(p => (
          <article className="job" key={p.slug}>
            <div className="job-head">
              <div style={{ minWidth: 0 }}>
                <h3>{p.name}</h3>
                <div className="org">{p.keywords}</div>
              </div>
              <button className="btn ghost" onClick={() => edit(p)}>Edit</button>
            </div>
            <div className="tags">
              {p.resume ? <span className="tag good"><Icon name="file" />Resume set</span>
                : <span className="tag warn"><Icon name="alert" />No resume</span>}
              <span className="tag"><Icon name="home" />{p.home_country || "United Arab Emirates"}</span>
              {p.job_type && <span className="tag" style={{ textTransform: "capitalize" }}>{p.job_type}</span>}
            </div>
          </article>
        ))}

        {E && (
          <form className="form" onSubmit={e => { e.preventDefault(); save(); }} noValidate>
            <section className="panel form">
              <h2>What to search for</h2>
              <label className="field"><span>Profile name</span>
                <input value={E.name} onChange={e => { set("name", e.target.value); setNameError(""); }}
                  aria-invalid={!!nameError} aria-describedby={nameError ? "name-err" : undefined} autoComplete="off" />
                {nameError && <span id="name-err" className="hint" style={{ color: "var(--low)" }} role="alert">{nameError}</span>}
              </label>
              <label className="field"><span>Job titles</span>
                <input value={E.keywords} onChange={e => set("keywords", e.target.value)} autoComplete="off" />
                <span className="hint">Separate with commas. Each title is searched on its own, for example: product designer, UX designer</span>
              </label>
              <label className="field"><span>Skip titles containing</span>
                <input value={csv(E.exclusions)} onChange={e => set("exclusions", list(e.target.value))} autoComplete="off" />
                <span className="hint">Optional, separated by commas, for example: senior, lead</span>
              </label>
              <label className="field"><span>Looking for</span>
                <select value={E.job_type || ""} onChange={e => set("job_type", e.target.value || null)}>
                  <option value="">Any type</option>
                  <option value="internship">Internship</option>
                  <option value="fulltime">Full-time</option>
                  <option value="parttime">Part-time</option>
                  <option value="contract">Contract</option>
                </select>
              </label>
            </section>

            <section className="panel form">
              <h2>Where the candidate can work</h2>
              <label className="field"><span>Country the candidate lives in</span>
                <input value={E.home_country} onChange={e => set("home_country", e.target.value)} autoComplete="off" />
                <span className="hint">On-site and hybrid jobs are only shown for this country.</span>
              </label>
              <label className="field"><span>Countries where the candidate can legally work</span>
                <input value={csv(E.work_rights)} onChange={e => set("work_rights", list(e.target.value))} autoComplete="off" />
                <span className="hint">Separated by commas. Anywhere else, only remote jobs open to this candidate are shown.</span>
              </label>
              <label className="field"><span>Never show jobs based in</span>
                <input value={csv(E.exclude_countries)} onChange={e => set("exclude_countries", list(e.target.value))} autoComplete="off" />
                <span className="hint">Optional, separated by commas.</span>
              </label>
              <label className="check">
                <input type="checkbox" checked={E.remote} onChange={e => set("remote", e.target.checked)} />
                Remote jobs only, even in the home country
              </label>
            </section>

            <section className="panel form">
              <h2>Resume</h2>
              <p className="hint">Jobs are scored against the selected resume. Up to 3 per profile; PDF, Word or text.</p>
              {!E.slug && <div className="notice info"><Icon name="alert" /><span>Save the profile first, then add a resume.</span></div>}
              {E.slug && resumes.length === 0 && <div className="notice"><Icon name="alert" /><span>No resume yet. Without one, jobs are listed but not scored.</span></div>}
              <div role="radiogroup" aria-label="Resume used for scoring">
                {resumes.map(name => (
                  <div className="resume-row" key={name}>
                    <label className="check" style={{ minWidth: 0 }}>
                      <input type="radio" name="active" checked={E.resume === `${E.slug}/${name}`}
                        onChange={() => set("resume", `${E.slug}/${name}`)} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
                      {E.resume === `${E.slug}/${name}` && <span className="tag good">In use</span>}
                    </label>
                    <button type="button" className="btn danger icon" onClick={() => deleteResume(name)} aria-label={`Delete ${name}`}>
                      <Icon name="trash" /></button>
                  </div>
                ))}
              </div>
              {E.slug && resumes.length < 3 && (
                <label className="field"><span>Add a resume</span>
                  <input type="file" accept=".pdf,.docx,.txt" onChange={uploadResume} disabled={busy} /></label>
              )}
              {resumes.length >= 3 && <p className="hint">Limit reached. Delete one to add another.</p>}
            </section>

            <div className="actions">
              <button type="submit" className="btn primary" disabled={busy}>Save profile</button>
              <button type="button" className="btn ghost" onClick={() => { setEditing(null); setMsg(null); }}>Back to profiles</button>
              <span className="spacer" />
              {E.slug && <button type="button" className="btn danger" onClick={() => remove(E.slug)}><Icon name="trash" />Delete profile</button>}
            </div>
          </form>
        )}
      </main>
    </>
  );
}
