import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { getFile } from "../../../lib/github";

// Reads the worker's committed results from the repo.
export async function GET() {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  // Defensive: older worker output can contain bare NaN (valid in Python,
  // illegal in JSON). Replace NaN values with null before parsing.
  const safe = (t: string) => JSON.parse(t.replace(/:\s*NaN\b/g, ": null"));
  const idxFile = await getFile("data/results/index.json");
  if (!idxFile) return NextResponse.json({ profiles: [], data: {} });
  const idx = safe(idxFile.text);
  const data: Record<string, any> = {};
  for (const p of idx.profiles || []) {
    const f = await getFile(`data/results/${p.slug}.json`);
    if (f) {
      const d = safe(f.text);
      // descriptions are only needed by the worker; keep the page light
      for (const j of d.jobs_newest_first || []) delete j.description;
      data[p.slug] = d;
    }
  }
  return NextResponse.json({ generated_at: idx.generated_at, profiles: idx.profiles, data });
}
