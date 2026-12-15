import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { listDir, putFile, deleteFile, getFile } from "../../../lib/github";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const MAX = 3;

// GET ?slug= : list a profile's resumes. POST: upload (enforces max 3).
// DELETE ?slug=&name= : remove one.
export async function GET(req: Request) {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const slug = new URL(req.url).searchParams.get("slug") || "";
  const files = await listDir(`resumes/${slug}`);
  return NextResponse.json({ resumes: files.map(f => f.name), max: MAX });
}

export async function POST(req: Request) {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const form = await req.formData();
  const slug = String(form.get("slug") || "");
  const file = form.get("file") as File | null;
  if (!slug || !file) return NextResponse.json({ error: "missing slug/file" }, { status: 400 });

  const existing = await listDir(`resumes/${slug}`);
  if (existing.length >= MAX) {
    return NextResponse.json({ error: `Max ${MAX} resumes. Delete one first.` }, { status: 409 });
  }
  const name = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
  const buf = Buffer.from(await file.arrayBuffer());
  await putFile(`resumes/${slug}/${name}`, buf.toString("base64"), `Add resume ${slug}/${name}`);

  // Auto-activate: if the profile has no valid resume set, point it at this one
  // so fit scoring works without the user having to tap the "active" radio.
  try {
    const pf = await getFile(`profiles/${slug}.json`);
    if (pf) {
      const prof = JSON.parse(pf.text);
      const current = prof.resume || "";
      const validActive = current.startsWith(`${slug}/`) &&
        existing.some(f => `${slug}/${f.name}` === current);
      if (!validActive) {
        prof.resume = `${slug}/${name}`;
        await putFile(`profiles/${slug}.json`,
          Buffer.from(JSON.stringify(prof, null, 2)).toString("base64"),
          `Set active resume for ${slug}`, pf.sha);
      }
    }
  } catch { /* non-fatal */ }
  return NextResponse.json({ ok: true, name });
}

export async function DELETE(req: Request) {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const u = new URL(req.url);
  const slug = u.searchParams.get("slug") || "";
  const name = u.searchParams.get("name") || "";
  const path = `resumes/${slug}/${name}`;
  const f = await getFile(path);
  if (f) await deleteFile(path, f.sha, `Delete resume ${path}`);
  try {
    const pf = await getFile(`profiles/${slug}.json`);
    if (pf) {
      const prof = JSON.parse(pf.text);
      if (prof.resume === `${slug}/${name}`) {
        const left = (await listDir(`resumes/${slug}`)).filter(x => x.name !== name);
        prof.resume = left.length ? `${slug}/${left[0].name}` : "";
        await putFile(`profiles/${slug}.json`,
          Buffer.from(JSON.stringify(prof, null, 2)).toString("base64"),
          `Update active resume for ${slug}`, pf.sha);
      }
    }
  } catch { /* non-fatal */ }
  return NextResponse.json({ ok: true });
}
