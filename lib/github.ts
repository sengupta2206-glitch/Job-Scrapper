// Minimal GitHub Contents API client. The app reads and writes the repo so the
// Python worker (which reads the same repo files) picks up changes on its next
// run. GITHUB_TOKEN is a fine-grained PAT with Contents read/write on the repo.
const REPO = process.env.GITHUB_REPO || "sengupta2206-glitch/Job-Scrapper";
const TOKEN = process.env.GITHUB_TOKEN || "";
const API = "https://api.github.com";
// Testing aid: when LOCAL_DATA_DIR is set, read repo files from disk instead of GitHub.
const LOCAL = process.env.LOCAL_DATA_DIR || "";

function headers(): Record<string, string> {
  // Auth only when a token is set. Reads work token-free on a public repo;
  // writes (profiles, resumes, workflow dispatch) still require the token.
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (TOKEN) h.Authorization = `Bearer ${TOKEN}`;
  return h;
}

export type GhFile = { name: string; path: string; sha: string; size: number };

export async function listDir(path: string): Promise<GhFile[]> {
  if (LOCAL) {
    const fs = await import("fs");
    const dir = `${LOCAL}/${path}`;
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).map(name => ({ name, path: `${path}/${name}`, sha: "local", size: 0 }));
  }
  const r = await fetch(`${API}/repos/${REPO}/contents/${path}`, {
    headers: headers(), cache: "no-store",
  });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`listDir ${path}: ${r.status}`);
  const j = await r.json();
  return Array.isArray(j) ? j : [];
}

export async function getFile(path: string): Promise<{ text: string; sha: string } | null> {
  if (LOCAL) {
    const fs = await import("fs");
    const f = `${LOCAL}/${path}`;
    return fs.existsSync(f) ? { text: fs.readFileSync(f, "utf-8"), sha: "local" } : null;
  }
  const r = await fetch(`${API}/repos/${REPO}/contents/${path}`, {
    headers: headers(), cache: "no-store",
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`getFile ${path}: ${r.status}`);
  const j = await r.json();
  return { text: Buffer.from(j.content, "base64").toString("utf-8"), sha: j.sha };
}

export async function putFile(path: string, contentB64: string, message: string, sha?: string) {
  const body: any = { message, content: contentB64, branch: "main" };
  if (sha) body.sha = sha;
  const r = await fetch(`${API}/repos/${REPO}/contents/${path}`, {
    method: "PUT", headers: headers(), body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`putFile ${path}: ${r.status} ${await r.text()}`);
  return r.json();
}

export async function deleteFile(path: string, sha: string, message: string) {
  const r = await fetch(`${API}/repos/${REPO}/contents/${path}`, {
    method: "DELETE", headers: headers(),
    body: JSON.stringify({ message, sha, branch: "main" }),
  });
  if (!r.ok) throw new Error(`deleteFile ${path}: ${r.status}`);
  return r.json();
}

// Fire the daily workflow on demand (needs the PAT to allow Actions).
export async function dispatchWorkflow(): Promise<boolean> {
  const r = await fetch(`${API}/repos/${REPO}/actions/workflows/daily.yml/dispatches`, {
    method: "POST", headers: headers(),
    body: JSON.stringify({ ref: "main" }),
  });
  return r.ok;
}

// Start the per-job briefing workflow (company research + fit check for one posting).
export async function dispatchBriefing(slug: string, url: string): Promise<boolean> {
  const r = await fetch(`${API}/repos/${REPO}/actions/workflows/briefing.yml/dispatches`, {
    method: "POST", headers: headers(),
    body: JSON.stringify({ ref: "main", inputs: { slug, url } }),
  });
  return r.ok;
}

// Is a job search running right now? Used so the page can say so and refresh itself when it ends.
export async function searchStatus(): Promise<{ running: boolean; startedAt: string | null }> {
  if (LOCAL) return { running: false, startedAt: null };
  const r = await fetch(`${API}/repos/${REPO}/actions/workflows/daily.yml/runs?per_page=5`, {
    headers: headers(), cache: "no-store",
  });
  if (!r.ok) return { running: false, startedAt: null };
  const runs: any[] = (await r.json()).workflow_runs || [];
  const live = runs.find(x => x.status !== "completed");
  return { running: !!live, startedAt: live ? live.run_started_at || live.created_at : null };
}
