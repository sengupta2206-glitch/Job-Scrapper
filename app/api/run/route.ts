import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { dispatchWorkflow, searchStatus } from "../../../lib/github";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const NO_STORE = { "Cache-Control": "no-store, max-age=0, must-revalidate" };

// GET: is a search running right now?
export async function GET() {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401, headers: NO_STORE });
  return NextResponse.json(await searchStatus(), { headers: NO_STORE });
}

// POST: start a fresh search now (also called automatically when a profile is saved).
export async function POST() {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401, headers: NO_STORE });
  const ok = await dispatchWorkflow();
  return NextResponse.json({ ok }, { headers: NO_STORE });
}
