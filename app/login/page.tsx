"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "../icons";

export default function Login() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    const r = await fetch("/api/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: pw }),
    });
    setBusy(false);
    if (r.ok) router.push("/");
    else setErr("That password is not right. Try again.");
  }

  return (
    <main className="center">
      <form className="panel" onSubmit={submit}>
        <div className="brand">
          <span className="logo"><Icon name="target" /></span>
          <div><h1>Job Scrapper</h1><div className="sub">Private. Enter your password to continue.</div></div>
        </div>
        <label className="field"><span>Password</span>
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoFocus
            autoComplete="current-password" aria-invalid={!!err} aria-describedby={err ? "pw-err" : undefined} />
          {err && <span id="pw-err" className="hint" style={{ color: "var(--low)" }} role="alert">{err}</span>}
        </label>
        <button className="btn primary" disabled={busy}>{busy ? "Checking…" : "Continue"}</button>
      </form>
    </main>
  );
}
