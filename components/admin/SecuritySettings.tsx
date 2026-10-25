"use client";

import Link from "next/link";
import { AlertCircle, ArrowLeft, Check, Copy, Download, ShieldCheck, Smartphone } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { AuthenticatorEnrollment, PaymentSecurityStatus, SecuritySettingsResult } from "@/lib/payment-security";
import { DemoPrivateNotice, useAdminCanWrite, useAdminReadOnly } from "./AdminAccess";
import styles from "./SecuritySettings.module.css";
import { QRCodeSVG } from "qrcode.react";

type Action = "start_enrollment" | "set_protection" | "regenerate_codes" | "start_recovery" | "remove_authenticator";
const actionTitles: Record<Action, string> = {
  start_enrollment: "Set up authenticator", set_protection: "Verify payment protection change",
  regenerate_codes: "Replace recovery codes", start_recovery: "Recover authenticator", remove_authenticator: "Remove authenticator",
};
const failureMessage = (cause: unknown) => cause instanceof Error ? cause.message : "Unable to update payment security. Try again.";
const timestamp = (value: number) => new Date(value * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

function SecurityHeader() {
  return <><Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className="head"><div><h1>Printine Payment 2FA</h1><p className="muted">Protect manual Printine fulfillment payments.</p></div></div></>;
}

export function SecuritySettings() {
  const readOnly = useAdminReadOnly(), canWrite = useAdminCanWrite();
  if (readOnly || !canWrite) return <section className={styles.page}><SecurityHeader />
    <DemoPrivateNotice title="Payment security is private">Only store owners and admins can view or change payment security.</DemoPrivateNotice></section>;
  return <AuthorizedSecuritySettings />;
}

function AuthorizedSecuritySettings() {
  const [status, setStatus] = useState<PaymentSecurityStatus | null>(null);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [draftProtection, setDraftProtection] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [password, setPassword] = useState(""), [code, setCode] = useState(""), [recoveryCode, setRecoveryCode] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [enrollment, setEnrollment] = useState<AuthenticatorEnrollment | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [error, setError] = useState(""), [dialogError, setDialogError] = useState(""), [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const verificationError = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    adminRequest<PaymentSecurityStatus>("/settings/security")
      .then(result => { if (active) { setStatus(result); setDraftProtection(result.protectionRequired); } })
      .catch(cause => { if (active) setError(failureMessage(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (action && !dialog.current?.open) dialog.current?.showModal();
    else if (!action && dialog.current?.open) dialog.current.close();
  }, [action]);
  useEffect(() => {
    if (dialogError) verificationError.current?.focus();
  }, [dialogError]);
  useEffect(() => {
    if (!enrollment) return;
    const timer = window.setTimeout(() => { setEnrollment(null); setSetupCode(""); setStatus(previous => previous ? { ...previous, pendingSetup: false } : previous); setMessage("The setup key expired. Start a new setup to continue."); }, Math.max(0, enrollment.expiresAt * 1000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [enrollment]);

  function clearProof() { setPassword(""); setCode(""); setRecoveryCode(""); }
  function begin(next: Action) { if (busy) return; clearProof(); setDialogError(""); setError(""); setMessage(""); setAction(next); }
  function closeDialog() { if (busy) return; clearProof(); setDialogError(""); setAction(null); }
  function acceptStatus(result: SecuritySettingsResult) {
    setStatus(result.status); setDraftProtection(result.status.protectionRequired);
    if (result.recoveryCodes) setRecoveryCodes(result.recoveryCodes);
  }
  async function reload() {
    if (busy) return;
    setBusy(true); setError("");
    try { const result = await adminRequest<PaymentSecurityStatus>("/settings/security"); setStatus(result); setDraftProtection(result.protectionRequired); }
    catch (cause) { setError(failureMessage(cause)); }
    finally { setBusy(false); setLoading(false); }
  }
  async function verifyAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !status || busy) return;
    const currentAction = action;
    const needsCode = currentAction !== "start_recovery" && (currentAction !== "start_enrollment" || status.authenticatorEnabled);
    if (!password || (needsCode && !/^[0-9]{6}$/.test(code)) || (currentAction === "start_recovery" && !recoveryCode.trim())) {
      setDialogError("Enter your password and the requested verification code."); return;
    }
    setBusy(true); setDialogError("");
    const body = { action: currentAction, password,
      ...(currentAction === "start_recovery" ? { recoveryCode: recoveryCode.trim() } : needsCode ? { code } : {}),
      ...(currentAction === "set_protection" ? { enabled: draftProtection, version: status.policyVersion } : {}),
    };
    clearProof();
    try {
      if (currentAction === "start_enrollment" || currentAction === "start_recovery") {
        const result = await adminRequest<AuthenticatorEnrollment>("/settings/security", { method: "POST", body: JSON.stringify(body) });
        setEnrollment({ secret: result.secret, otpAuthUri: result.otpAuthUri, expiresAt: result.expiresAt }); setSetupCode(""); setRecoveryCodes([]);
        setStatus(previous => previous ? { ...previous, pendingSetup: true, recoveryCodesRemaining: currentAction === "start_recovery" ? Math.max(0, previous.recoveryCodesRemaining - 1) : previous.recoveryCodesRemaining } : previous);
        setMessage("Scan the QR code with your authenticator, then enter its code to finish. Existing payment protection stays in effect.");
      } else {
        const result = await adminRequest<SecuritySettingsResult>("/settings/security", { method: "POST", body: JSON.stringify(body) });
        acceptStatus(result);
        if (currentAction === "remove_authenticator") { setEnrollment(null); setSetupCode(""); setRecoveryCodes([]); }
        setMessage(currentAction === "set_protection" ? "Payment protection updated. Wait for a fresh authenticator code before another protected action."
          : currentAction === "regenerate_codes" ? "New recovery codes are ready. Previous recovery codes no longer work."
            : "Authenticator removed.");
      }
      setAction(null);
    } catch (cause) {
      const message = failureMessage(cause);
      setDialogError(currentAction === "start_enrollment" && !status.authenticatorEnabled && message.startsWith("Verification failed") ? "Check your account password and try again." : message);
    }
    finally { setBusy(false); }
  }
  async function confirmSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !/^[0-9]{6}$/.test(setupCode)) return;
    setBusy(true); setError("");
    const verification = setupCode; setSetupCode("");
    try {
      const result = await adminRequest<SecuritySettingsResult>("/settings/security", { method: "POST", body: JSON.stringify({ action: "confirm_enrollment", code: verification }) });
      acceptStatus(result); setEnrollment(null);
      setMessage("Authenticator verified. Save your recovery codes now. Wait for a fresh authenticator code before saving protection or approving a payment.");
    } catch (cause) { setError(failureMessage(cause)); }
    finally { setBusy(false); }
  }
  async function copy(value: string, success: string) {
    try { await navigator.clipboard.writeText(value); setMessage(success); }
    catch { setError("Unable to copy. Select and copy the displayed value manually."); }
  }
  function downloadCodes() {
    const blob = new Blob(["Printine fulfillment payment recovery codes\n\n" + recoveryCodes.join("\n") + "\n\nEach code can be used once to recover your authenticator. Store securely.\n"], { type: "text/plain" });
    const url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url; anchor.download = "printine-recovery-codes.txt"; anchor.click(); URL.revokeObjectURL(url);
  }
  const needsCode = Boolean(action && action !== "start_recovery" && (action !== "start_enrollment" || status?.authenticatorEnabled));
  return <section className={styles.page}><SecurityHeader />
    {error && <div className={styles.error} role="alert"><AlertCircle size={18} aria-hidden="true" /><div><strong>Unable to update payment security</strong><p>{error}</p></div></div>}
    {message && <div className={styles.notice} role="status">{message}</div>}
    {loading ? <div className="box muted" role="status">Loading payment security…</div> : !status ? <div className="box"><p className="muted">Payment security could not be loaded.</p><button className="btn" onClick={reload} disabled={busy}>Retry</button></div> : <>
      <div className={`box ${styles.card}`}>
        <div className={styles.sectionHead}><div className={styles.title}><ShieldCheck size={19} aria-hidden="true" /><h2>Manual fulfillment payment protection</h2></div><span className={`${styles.badge} ${status.protectionRequired ? styles.enabled : ""}`}>{status.protectionRequired ? "Required" : "Optional"}</span></div>
        <p className="muted">This store setting requires a fresh authenticator code before manual Printine fulfillment payments. Each approval is valid for one specific payment.</p>
        <label className={styles.toggle}><input type="checkbox" checked={draftProtection} disabled={busy || !status.authenticatorEnabled} onChange={event => { setDraftProtection(event.target.checked); setMessage(""); }} /><span>Require 2FA for manual Printine payments</span></label>
        {!status.authenticatorEnabled && <p className={styles.hint}>Set up your authenticator before changing payment protection.</p>}
        <div className={styles.footer}><span className={styles.hint}>Password and authenticator verification are required to enable or disable protection.</span><button className="btn primary" disabled={busy || !status.authenticatorEnabled || draftProtection === status.protectionRequired} onClick={() => begin("set_protection")}>Save protection</button></div>
      </div>
      <div className={`box ${styles.card}`}>
        <div className={styles.sectionHead}><div className={styles.title}><Smartphone size={19} aria-hidden="true" /><h2>Your authenticator</h2></div><span className={`${styles.badge} ${status.authenticatorEnabled ? styles.enabled : ""}`}>{status.authenticatorEnabled ? "Enabled" : "Not configured"}</span></div>
        <p className="muted">Use a TOTP authenticator app. Your authenticator belongs to your admin account; payment protection applies to the store.</p>
        <div className={styles.detail}><span>Recovery codes remaining</span><strong>{status.recoveryCodesRemaining}</strong></div>
        {status.updatedAt && <div className={styles.detail}><span>Last updated</span><span>{timestamp(status.updatedAt)}</span></div>}
        <div className={styles.actions}>
          <button className="btn" disabled={busy} onClick={() => begin("start_enrollment")}>{status.authenticatorEnabled ? "Replace authenticator" : "Set up authenticator"}</button>
          {status.authenticatorEnabled && <><button className="btn" disabled={busy} onClick={() => begin("regenerate_codes")}>Replace recovery codes</button><button className="btn" disabled={busy || status.protectionRequired} onClick={() => begin("remove_authenticator")}>Remove authenticator</button></>}
        </div>
        {status.authenticatorEnabled && <p className={styles.hint}>{status.protectionRequired ? "Disable payment protection with step-up verification before removing your authenticator. " : ""}Lost access to your app? <button className={styles.textButton} disabled={busy || status.recoveryCodesRemaining === 0} onClick={() => begin("start_recovery")}>Use a recovery code</button></p>}
      </div>
      {status.pendingSetup && <div className={`box ${styles.card}`}>
        <div className={styles.sectionHead}><h2>Finish authenticator setup</h2><span className={styles.badge}>Pending verification</span></div>
        {enrollment ? <div className={styles.setupGuide}>
          <div className={styles.qrFrame}><QRCodeSVG value={enrollment.otpAuthUri} size={224} level="M" marginSize={4} bgColor="#ffffff" fgColor="#17202a" role="img" aria-label="Authenticator setup QR code" /></div>
          <div className={styles.setupInstructions}>
            <h3>Scan with your authenticator</h3>
            <p className="muted">Open your authenticator app, choose to add an account, and scan this QR code. Enter the 6-digit code below to finish.</p>
            <details className={styles.manualSetup}><summary>Can’t scan? Enter a setup key instead</summary>
              <p className={styles.hint}>Choose a time-based key: 6 digits, a 30-second period and SHA-1.</p>
              <label className={styles.hint} htmlFor="authenticator-key">Setup key · shown once</label><div className={styles.secretRow}><code id="authenticator-key" className={styles.secret}>{enrollment.secret}</code><button className="btn" type="button" onClick={() => copy(enrollment.secret, "Setup key copied.")}><Copy size={14} aria-hidden="true" /> Copy</button></div>
            </details>
            <p className={styles.hint}>Expires {timestamp(enrollment.expiresAt)}. Keep the QR code and setup key private. Both disappear after verification or when you leave this page.</p>
          </div>
        </div> : <p className="muted">If you already added the setup key, enter its code below. To get a new key, restart setup with your password{status.authenticatorEnabled ? " and current authenticator code" : ""}.</p>}
        <form onSubmit={confirmSetup}><label className="field"><span>Authenticator code</span><input className="input" aria-label="Setup authenticator code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={setupCode} onChange={event => setSetupCode(event.target.value)} required disabled={busy} /></label>
          <div className={styles.formActions}><button className="btn" type="button" disabled={busy} onClick={() => { setEnrollment(null); setSetupCode(""); begin("start_enrollment"); }}>Restart setup</button><button className="btn primary" disabled={busy || !/^[0-9]{6}$/.test(setupCode)}>Verify authenticator</button></div>
        </form>
      </div>}
      {recoveryCodes.length > 0 && <div className={`box ${styles.card}`}>
        <div className={styles.sectionHead}><h2>Save your recovery codes</h2><span className={styles.badge}>Shown once</span></div>
        <p className="muted">Store these codes somewhere secure. Each code can be used once, with your password, to set up a replacement authenticator. Recovery never approves a payment or disables payment protection.</p>
        <ul className={styles.codes}>{recoveryCodes.map(value => <li key={value}><code>{value}</code></li>)}</ul>
        <div className={styles.actions}><button className="btn" onClick={() => copy(recoveryCodes.join("\n"), "Recovery codes copied.")}><Copy size={14} aria-hidden="true" /> Copy codes</button><button className="btn" onClick={downloadCodes}><Download size={14} aria-hidden="true" /> Download</button></div>
        <div className={styles.formActions}><button className="btn primary" onClick={() => setRecoveryCodes([])}><Check size={14} aria-hidden="true" /> I’ve saved these codes</button></div>
      </div>}
      <p className={styles.hint}>Customer Stripe Checkout is independent of this setting. Automatic or unattended fulfillment payments are not enabled by these controls.</p>
    </>}
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="security-action-title" onCancel={event => { event.preventDefault(); closeDialog(); }} onClose={closeDialog}>
      {action && <form onSubmit={verifyAction} aria-describedby={dialogError ? "security-verification-error" : undefined}>
        <h2 id="security-action-title">{actionTitles[action]}</h2>
        <p className="muted">{action === "start_recovery" ? "Enter your password and one unused recovery code. This starts authenticator replacement and keeps payment protection active." : action === "regenerate_codes" ? "Your existing recovery codes will stop working. Verify your identity to generate a new set." : action === "set_protection" ? `Verify your identity to ${draftProtection ? "enable" : "disable"} mandatory payment verification.` : action === "remove_authenticator" ? "Removing your authenticator also invalidates its recovery codes." : "Verify your identity before receiving a new authenticator setup key."}</p>
        {dialogError && <div ref={verificationError} id="security-verification-error" className={styles.error} role="alert" tabIndex={-1}><AlertCircle size={18} aria-hidden="true" /><div><strong>Verification failed</strong><p>{dialogError}</p></div></div>}
        <label className="field"><span>Account password</span><input className="input" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required maxLength={128} disabled={busy} /></label>
        {needsCode && <label className="field"><span>Authenticator code</span><input className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value)} required disabled={busy} /></label>}
        {action === "start_recovery" && <label className="field"><span>Recovery code</span><input className="input" type="password" autoComplete="off" maxLength={80} value={recoveryCode} onChange={event => setRecoveryCode(event.target.value)} required disabled={busy} /></label>}
        {needsCode && <p className={styles.hint}>Each authenticator code can be used once. Wait for a fresh code after setup or another protected action.</p>}
        <div className={styles.formActions}><button className="btn" type="button" disabled={busy} onClick={closeDialog}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? "Verifying…" : "Verify and continue"}</button></div>
      </form>}
    </dialog>
  </section>;
}
