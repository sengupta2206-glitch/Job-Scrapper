import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { getFile } from "../../../lib/github";

// Never cache: every visit reads the latest saved results and the latest profile rules.
export const dynamic = "force-dynamic";
export const revalidate = 0;
const NO_STORE = { "Cache-Control": "no-store, max-age=0, must-revalidate" };

// Reads the worker's committed results from the repo.
export async function GET() {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401, headers: NO_STORE });
  // Defensive: older worker output can contain bare NaN (valid in Python,
  // illegal in JSON). Replace NaN values with null before parsing.
  const safe = (t: string) => JSON.parse(t.replace(/:\s*NaN\b/g, ": null"));
  const idxFile = await getFile("data/results/index.json");
  if (!idxFile) return NextResponse.json({ profiles: [], data: {} }, { headers: NO_STORE });
  const idx = safe(idxFile.text);
  const data: Record<string, any> = {};
  for (const p of idx.profiles || []) {
    const f = await getFile(`data/results/${p.slug}.json`);
    if (!f) continue;
    const d = safe(f.text);

    // Apply the profile's exclusions as they are RIGHT NOW, so a word added in
    // Manage takes effect on the next page load, not only after the next search.
    let exclusions: string[] = [];
    try {
      const pf = await getFile(`profiles/${p.slug}.json`);
      if (!pf) continue;                      // profile was deleted: do not show its old results
      exclusions = (JSON.parse(pf.text).exclusions || []).map((x: any) => String(x).trim().toLowerCase()).filter(Boolean);
    } catch { /* keep the saved list if the profile cannot be read */ }
    const all: any[] = d.jobs_newest_first || [];
    const hit = (j: any) => exclusions.some(x => String(j.title || "").toLowerCase().includes(x));
    const jobs = all.filter(j => !hit(j));
    const removed = all.length - jobs.length;
    const scored = jobs.filter(j => typeof j.fit === "number");
    d.jobs_newest_first = jobs;
    // an excluded job must not appear anywhere, including the "filtered out" list
    if (Array.isArray(d.rejected)) d.rejected = d.rejected.filter((j: any) => !hit(j));
    d.exclusions_applied = exclusions;
    d.count = scored.length;
    p.count = scored.length;                  // the profile badge must match the list
    if (d.stats) {
      d.stats.eligible = scored.filter(j => j.status === "ok").length;
      d.stats.unclear = scored.filter(j => j.status === "unclear").length;
      d.stats.pending = jobs.length - scored.length;
      d.stats.filtered_out = (d.stats.filtered_out || 0) + removed;
    }
    // descriptions are only needed by the worker; keep the page light
    for (const j of jobs) delete j.description;
    data[p.slug] = d;
  }
  const profiles = (idx.profiles || []).filter((p: any) => data[p.slug]);
  return NextResponse.json({ generated_at: idx.generated_at, profiles, data }, { headers: NO_STORE });
}
