"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { adminRequest, login, setAdminReadOnlySession } from "@/lib/admin/auth-client";
import { AuthBrand } from "@/components/admin/AuthBrand";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [demoPending, setDemoPending] = useState(false);

  useEffect(() => {
    let active = true;
    adminRequest<{ enabled: boolean }>("/auth/demo").then(result => { if (active) setDemoEnabled(result.enabled); }).catch(() => {});
    return () => { active = false; };
  }, []);

  async function enterDemo() {
    setDemoPending(true); setError("");
    try {
      await adminRequest("/auth/demo", { method: "POST" });
      setAdminReadOnlySession(true);
      // Drop any RSC/browser state from a previously authenticated admin session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Privilege changes must discard the router cache.
      window.location.assign("/admin/dashboard");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to open the demo."); }
    finally { setDemoPending(false); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError("");
    try {
      await login(email, password, remember);
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Privilege changes must discard the router cache.
      window.location.assign("/admin/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="login">
      <form className="loginbox" onSubmit={submit}>
        <AuthBrand />
        <div className="auth-kicker">WELCOME BACK</div>
        <h2>Welcome back</h2>
        <p className="muted">Sign in to manage Canvas &amp; Co.</p>
        <div className="field">
          <label>Email</label>
          <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label>Password</label>
          <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error ? <p className="muted" style={{ color: "#b42318" }}>{error}</p> : null}
        <div style={{ display: "flex", justifyContent: "space-between", margin: "10px 0 18px" }} className="muted">
          <label>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember me
          </label>
          <Link href="/admin/forgot-password">Forgot password?</Link>
        </div>
        <button className="btn primary" style={{ width: "100%", padding: 11 }} type="submit" disabled={pending || demoPending}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
        {demoEnabled ? <div className="admin-demo-entry"><span>Just exploring?</span><button className="btn" type="button" disabled={pending || demoPending} onClick={() => void enterDemo()}>{demoPending ? "Opening demo…" : "Explore the read-only demo"}<span aria-hidden="true">↗</span></button><small>No account needed. Personal details are hidden.</small></div> : null}
        <p className="muted" style={{ textAlign: "center", marginTop: 16 }}><Link href="/">Back to storefront</Link></p>
      </form>
    </div>
  );
}
