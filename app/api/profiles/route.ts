import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { listDir, getFile, putFile, deleteFile } from "../../../lib/github";

function slugify(name: string) {
  return (name || "profile").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "profile";
}

// GET: all profiles. POST: create/update one. DELETE: remove one.
export async function GET() {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const files = await listDir("profiles");
  const profiles = [];
  for (const f of files) {
    if (!f.name.endsWith(".json")) continue;
    const file = await getFile(f.path);
    if (file) profiles.push({ slug: f.name.replace(/\.json$/, ""), ...JSON.parse(file.text) });
  }
  return NextResponse.json({ profiles });
}

export async function POST(req: Request) {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const body = await req.json();
  const slug = body.slug || slugify(body.name);
  const profile = {
    name: body.name || "Untitled",
    keywords: body.keywords || "",
    exclusions: Array.isArray(body.exclusions) ? body.exclusions
      : String(body.exclusions || "").split(",").map((s: string) => s.trim()).filter(Boolean),
    locations: Array.isArray(body.locations) ? body.locations
      : String(body.locations || "").split(",").map((s: string) => s.trim()).filter(Boolean),
    remote: !!body.remote,
    job_type: body.job_type || null,
    freshness: body.freshness || "30d",
    limit: Number(body.limit) || 50,
    country: body.country || "",
    resume: body.resume || "",
  };
  const path = `profiles/${slug}.json`;
  const existing = await getFile(path);
  await putFile(path, Buffer.from(JSON.stringify(profile, null, 2)).toString("base64"),
    `Update profile ${slug}`, existing?.sha);
  return NextResponse.json({ ok: true, slug });
}

export async function DELETE(req: Request) {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const slug = new URL(req.url).searchParams.get("slug");
  if (!slug) return NextResponse.json({ error: "no slug" }, { status: 400 });
  const path = `profiles/${slug}.json`;
  const f = await getFile(path);
  if (f) await deleteFile(path, f.sha, `Delete profile ${slug}`);
  return NextResponse.json({ ok: true });
}
