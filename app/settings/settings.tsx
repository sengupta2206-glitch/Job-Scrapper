"use client";
import { useEffect, useState } from "react";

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
const list = (v: string) => v.split(",").map(s => s.trim()).filter(Boolean);

export default function Settings() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [resumes, setResumes] = useState<string[]>([]);
  const [msg, setMsg] = useState("");

  async function load() {
    const r = await fetch("/api/profiles", { cache: "no-store" });
    const j = await r.json();
    setProfiles(j.profiles || []);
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
    setEditing(prof);
    loadResumes(prof.slug);
    setMsg("");
  }

  async function save() {
    if (!editing) return;
    setMsg("Saving…");
    const r = await fetch("/api/profiles", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editing),
    });
    const j = await r.json();
    if (r.ok) { setMsg("Saved ✓ — changes apply on the next search"); await load(); setEditing({ ...editing, slug: j.slug }); loadResumes(j.slug); }
    else setMsg(j.error || "Error — could not save");
  }

  async function remove(slug: string) {
    if (!confirm("Delete this profile?")) return;
    await fetch(`/api/profiles?slug=${slug}`, { method: "DELETE" });
    setEditing(null); load();
  }

  async function uploadResume(e: React.ChangeEvent<HTMLInputElement>) {
    if (!editing || !editing.slug) { setMsg("Save the profile first, then add resumes."); return; }
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("slug", editing.slug); fd.append("file", file);
    setMsg("Uploading…");
    const r = await fetch("/api/resumes", { method: "POST", body: fd });
    const j = await r.json();
    if (r.ok) {
      setMsg("Resume added ✓");
      const path = `${editing.slug}/${j.name}`;
      setEditing(prev => (prev && !prev.resume) ? { ...prev, resume: path } : prev);
      loadResumes(editing.slug);
    } else setMsg(j.error || "Upload failed");
    e.target.value = "";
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
      <header>
        <h1>Manage profiles</h1>
        <span className="spacer" />
        <a className="btn ghost" href="/">← Results</a>
      </header>
      <main>
        {!E && (
          <>
            <button className="btn" onClick={() => edit(null)}>+ New profile</button>
            <div style={{ marginTop: 14 }}>
              {profiles.map(p => (
                <div className="card" key={p.slug}>
                  <div className="top">
                    <div>
                      <p className="title">{p.name}</p>
                      <div className="co">{p.keywords}</div>
                      <div className="meta">
                        <span>{p.resume ? "📄 resume set" : "⚠ no resume"}</span>
                        <span>🏠 {p.home_country || "United Arab Emirates"}</span>
                      </div>
                    </div>
                    <button className="btn ghost" onClick={() => edit(p)}>Edit</button>
                  </div>
                </div>
              ))}
              {!profiles.length && <div className="empty">No profiles yet. Create one.</div>}
            </div>
          </>
        )}

        {E && (
          <div className="card">
            <label>Profile name (one per candidate / job hunt)</label>
            <input value={E.name} onChange={e => set("name", e.target.value)} placeholder="e.g. Product Designer" />

            <label>Job titles to search — separate with commas, each is searched on its own</label>
            <input value={E.keywords} onChange={e => set("keywords", e.target.value)}
              placeholder="product designer, interaction designer, UX designer" />

            <label>Skip titles containing (commas)</label>
            <input value={csv(E.exclusions)} onChange={e => set("exclusions", list(e.target.value))}
              placeholder="senior, lead, director" />

            <hr style={{ border: "none", borderTop: "1px solid var(--line)", margin: "16px 0 4px" }} />
            <label>Country the candidate lives in — on-site and hybrid jobs are only shown here</label>
            <input value={E.home_country} onChange={e => set("home_country", e.target.value)}
              placeholder="United Arab Emirates" />

            <label>Countries where the candidate can legally work (commas) — elsewhere, only remote jobs open to anyone are shown</label>
            <input value={csv(E.work_rights)} onChange={e => set("work_rights", list(e.target.value))}
              placeholder="United Arab Emirates, India" />

            <label>Never show jobs based in (commas)</label>
            <input value={csv(E.exclude_countries)} onChange={e => set("exclude_countries", list(e.target.value))}
              placeholder="India" />

            <div className="row">
              <div style={{ flex: 1 }}>
                <label>Looking for</label>
                <select value={E.job_type || ""} onChange={e => set("job_type", e.target.value || null)}>
                  <option value="">Any type</option>
                  <option value="internship">Internship</option>
                  <option value="fulltime">Full-time</option>
                  <option value="parttime">Part-time</option>
                  <option value="contract">Contract</option>
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label>Posted within</label>
                <select value={E.freshness} onChange={e => set("freshness", e.target.value)}>
                  <option value="24h">Last 24h</option>
                  <option value="72h">Last 3 days</option>
                  <option value="1w">Last week</option>
                  <option value="2w">Last 2 weeks</option>
                  <option value="30d">Last 30 days</option>
                </select>
              </div>
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
              <input type="checkbox" style={{ width: "auto" }} checked={E.remote}
                onChange={e => set("remote", e.target.checked)} /> Remote jobs only (even in the home country)
            </label>

            <hr style={{ border: "none", borderTop: "1px solid var(--line)", margin: "16px 0" }} />
            <label>Resumes for this profile (max 3) — jobs are scored against the active one</label>
            {!E.slug && <div className="sub">Save the profile first, then you can add resumes.</div>}
            {resumes.map(name => (
              <div className="row" key={name} style={{ justifyContent: "space-between" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}>
                  <input type="radio" name="active" style={{ width: "auto" }}
                    checked={E.resume === `${E.slug}/${name}`}
                    onChange={() => set("resume", `${E.slug}/${name}`)} />
                  {name} {E.resume === `${E.slug}/${name}` && <span className="tag">active</span>}
                </label>
                <button className="btn danger" onClick={() => deleteResume(name)}>Delete</button>
              </div>
            ))}
            {E.slug && resumes.length < 3 &&
              <input type="file" accept=".pdf,.docx,.txt" onChange={uploadResume} style={{ marginTop: 8 }} />}
            {resumes.length >= 3 && <div className="sub">Max reached — delete one to add another.</div>}

            <div className="row" style={{ marginTop: 18 }}>
              <button className="btn" onClick={save}>Save profile</button>
              {E.slug && <button className="btn danger" onClick={() => remove(E.slug)}>Delete profile</button>}
              <button className="btn ghost" onClick={() => setEditing(null)}>Back</button>
              <span className="sub">{msg}</span>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
