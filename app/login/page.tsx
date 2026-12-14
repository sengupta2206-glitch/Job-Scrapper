"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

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
    else setErr("Wrong password. Try again.");
  }

  return (
    <div className="center">
      <form className="box" onSubmit={submit}>
        <h1>Job Scrapper</h1>
        <div className="sub">Private. Enter your password to continue.</div>
        <label>Password</label>
        <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoFocus />
        {err && <div className="err">{err}</div>}
        <button className="btn" style={{ marginTop: 14, width: "100%" }} disabled={busy}>
          {busy ? "Checking…" : "Enter"}
        </button>
      </form>
    </div>
  );
}
