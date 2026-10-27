"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { adminRequest, login, setAdminReadOnlySession } from "@/lib/admin/auth-client";
import { AuthBrand } from "@/components/admin/AuthBrand";
import {TurnstileChallenge,type TurnstileChallengeHandle} from "@/components/TurnstileChallenge";
import styles from "./LoginPage.module.css";

export default function LoginPage() {
  const challenge=useRef<TurnstileChallengeHandle>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
      if(!challenge.current)throw Error("Security verification is not ready. Try again.");
      const token=await challenge.current.getToken();
      if(token)await login(email,password,remember,token);else await login(email,password,remember);
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Privilege changes must discard the router cache.
      window.location.assign("/admin/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in");
    } finally {
      challenge.current?.reset();setPending(false);
    }
  }

  return (
    <main className={`login ${styles.page}`}>
      <div className={styles.container}>
        <form className={styles.card} onSubmit={submit} aria-labelledby="admin-login-heading">
          <AuthBrand />
          <header className={styles.header}>
            <h1 id="admin-login-heading">Welcome back</h1>
            <p>Sign in to manage Canvas &amp; Co.</p>
          </header>
          <div className={styles.field}>
            <label htmlFor="admin-login-email">Email address</label>
            <div className={styles.inputWrap}><Mail size={17} aria-hidden="true" /><input id="admin-login-email" type="email" autoComplete="username" placeholder="you@example.com" required value={email} disabled={pending || demoPending} onChange={event => setEmail(event.target.value)} /></div>
          </div>
          <div className={styles.field}>
            <label htmlFor="admin-login-password">Password</label>
            <div className={styles.inputWrap}><LockKeyhole size={17} aria-hidden="true" /><input id="admin-login-password" className={styles.passwordInput} type={showPassword ? "text" : "password"} autoComplete="current-password" required value={password} disabled={pending || demoPending} onChange={event => setPassword(event.target.value)} /><button type="button" className={styles.reveal} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} disabled={pending || demoPending} onClick={() => setShowPassword(current => !current)}>{showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></div>
          </div>
          <div className={styles.options}>
            <label><input type="checkbox" checked={remember} disabled={pending || demoPending} onChange={event => setRemember(event.target.checked)} /> Remember me</label>
            <Link href="/admin/forgot-password">Forgot password?</Link>
          </div>
          <TurnstileChallenge ref={challenge} action="admin_login"/>
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <button className={`btn primary ${styles.submit}`} type="submit" disabled={pending || demoPending}>{pending ? "Signing in…" : "Sign in"}<ArrowRight size={16} aria-hidden="true" /></button>
          {demoEnabled ? <div className={`admin-demo-entry ${styles.demo}`}><span>Just exploring?</span><button className="btn" type="button" disabled={pending || demoPending} onClick={() => void enterDemo()}>{demoPending ? "Opening demo…" : "Explore the read-only demo"}<ArrowRight size={15} aria-hidden="true" /></button><small>No account needed. Personal details are hidden.</small></div> : null}
        </form>
        <Link href="/" className={styles.storefront}><ArrowLeft size={14} aria-hidden="true" /> Back to storefront</Link>
      </div>
    </main>
  );
}
