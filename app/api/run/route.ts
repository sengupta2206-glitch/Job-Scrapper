import { NextResponse } from "next/server";
import { isAuthed } from "../../../lib/auth";
import { dispatchWorkflow } from "../../../lib/github";

// "Refresh now" — triggers the GitHub Actions search immediately.
export async function POST() {
  if (!isAuthed()) return NextResponse.json({ error: "unauth" }, { status: 401 });
  const ok = await dispatchWorkflow();
  return NextResponse.json({ ok });
}
