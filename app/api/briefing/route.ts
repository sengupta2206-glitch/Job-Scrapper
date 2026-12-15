import { NextResponse } from "next/server";
import crypto from "crypto";
import { isAuthed } from "../../../lib/auth";
import { getFile, dispatchBriefing } from "../../../lib/github";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const NO_STORE = { "Cache-Control": "no-store, max-age=0, must-revalidate" };

const okSlug = (s: string) => /^[a-z0-9-]{1,60}$/.test(s);
const okUrl = (u: string) => /^https?:\/\//.test(u) && u.length < 600;
const idOf = (url: string) => crypto.createHash("sha1").update(url, "utf8").digest("hex").slice(0, 16);

// GET ?slug=&url=  -> the saved briefing for that job, or { status: "none" }.
export async function GET(req: Request) {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401, headers: NO_STORE });
  const q = new URL(req.url).searchParams;
  const slug = q.get("slug") || "", url = q.get("url") || "";
  if (!okSlug(slug) || !okUrl(url)) return NextResponse.json({ error: "bad request" }, { status: 400, headers: NO_STORE });
  const f = await getFile(`data/briefings/${slug}/${idOf(url)}.json`);
  if (!f) return NextResponse.json({ status: "none" }, { headers: NO_STORE });
  return NextResponse.json({ status: "ready", briefing: JSON.parse(f.text) }, { headers: NO_STORE });
}

// POST { slug, url } -> start building the briefing (takes about a minute).
export async function POST(req: Request) {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401, headers: NO_STORE });
  const { slug = "", url = "" } = await req.json().catch(() => ({}));
  if (!okSlug(slug) || !okUrl(url)) return NextResponse.json({ error: "bad request" }, { status: 400, headers: NO_STORE });
  const ok = await dispatchBriefing(slug, url);
  return NextResponse.json({ ok }, { headers: NO_STORE });
}
