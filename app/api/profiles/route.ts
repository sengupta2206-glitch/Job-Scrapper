import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { listDir, getFile, putFile, deleteFile } from "../../../lib/github";

export const dynamic = "force-dynamic";
export const revalidate = 0;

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
  const list = (v: any) => Array.isArray(v) ? v.map((x: any) => String(x).trim()).filter(Boolean)
    : String(v || "").split(",").map((x: string) => x.trim()).filter(Boolean);
  const home = String(body.home_country || "United Arab Emirates").trim();
  const rights = list(body.work_rights);
  const profile = {
    name: body.name || "Untitled",
    keywords: body.keywords || "",
    exclusions: list(body.exclusions),
    home_country: home,
    work_rights: rights.includes(home) ? rights : [home, ...rights],
    exclude_countries: list(body.exclude_countries),
    remote: !!body.remote,
    job_type: body.job_type || null,
    freshness: body.freshness || "30d",
    limit: Number(body.limit) || 50,
    resume: body.resume || "",
  };
  const path = `profiles/${slug}.json`;
  const existing = await getFile(path);
  if (!profile.resume && existing) {
    try { profile.resume = JSON.parse(existing.text).resume || ""; } catch {}
  }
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
