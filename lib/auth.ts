import crypto from "crypto";
import { cookies } from "next/headers";

// Single-password gate. The cookie holds a hash of the password, so the raw
// password is never stored in the browser. APP_PASSWORD is set in Vercel env.
export function expectedToken(): string {
  const pw = process.env.APP_PASSWORD || "";
  return crypto.createHash("sha256").update("jobscrapper:" + pw).digest("hex");
}

export function checkPassword(input: string): boolean {
  const pw = process.env.APP_PASSWORD || "";
  // constant-time compare
  const a = Buffer.from(input || "");
  const b = Buffer.from(pw);
  return a.length === b.length && crypto.timingSafeEqual(a, b) && pw.length > 0;
}

export function isAuthed(): boolean {
  // Password gate can be switched off for now via AUTH_DISABLED=true in env.
  // All the login code stays in place — flip the flag off to re-enable it.
  if (process.env.AUTH_DISABLED === "true") return true;
  const c = cookies().get("auth")?.value;
  return !!c && c === expectedToken();
}

export const COOKIE = "auth";
