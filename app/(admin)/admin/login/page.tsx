"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { login } from "@/lib/admin/auth-client";
import { AuthBrand } from "@/components/admin/AuthBrand";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError("");
    try {
      await login(email, password, remember);
      router.replace("/admin/dashboard");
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
        <button className="btn primary" style={{ width: "100%", padding: 11 }} type="submit" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
        <p className="muted" style={{ textAlign: "center", marginTop: 16 }}><Link href="/">Back to storefront</Link></p>
      </form>
    </div>
  );
}
