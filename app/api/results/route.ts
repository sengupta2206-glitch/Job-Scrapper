import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { getFile } from "../../../lib/github";

// Reads the worker's committed results from the repo.
export async function GET() {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const idxFile = await getFile("data/results/index.json");
  if (!idxFile) return NextResponse.json({ profiles: [], data: {} });
  const idx = JSON.parse(idxFile.text);
  const data: Record<string, any> = {};
  for (const p of idx.profiles || []) {
    const f = await getFile(`data/results/${p.slug}.json`);
    if (f) data[p.slug] = JSON.parse(f.text);
  }
  return NextResponse.json({ generated_at: idx.generated_at, profiles: idx.profiles, data });
}
