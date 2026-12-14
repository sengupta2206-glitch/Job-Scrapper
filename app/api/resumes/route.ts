import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { listDir, putFile, deleteFile, getFile } from "../../../lib/github";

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
  return NextResponse.json({ ok: true });
}
