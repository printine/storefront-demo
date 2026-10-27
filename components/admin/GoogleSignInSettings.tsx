"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Activity, ArrowLeft, CheckCircle2, Copy, LogIn, ShieldCheck, X } from "lucide-react";
import { CredentialField } from "./CredentialField";
import { adminRequest } from "@/lib/admin/auth-client";

type Status = { enabled: boolean; ready: boolean; clientId: string; clientIdManaged?:boolean; clientSecretHint: string | null; redirectUri: string; updatedAt: number | null; credentialSources?: Record<string,"worker"|"database"|"none"> };
const failure = (cause: unknown) => cause instanceof Error ? cause.message : "Could not load Google sign-in settings.";

export function GoogleSignInSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [removeSecrets,setRemoveSecrets]=useState<string[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");

  useEffect(() => {
    adminRequest<Status>("/settings/google")
      .then((next) => { setRemoveSecrets([]);setStatus(next); setClientId(next.clientId); setEnabled(next.enabled); })
      .catch((cause) => setError(failure(cause)));
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const next = await adminRequest<Status>("/settings/google", { method: "PUT", body: JSON.stringify({ enabled, removeSecrets, clientId: clientId.trim(), ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}) }) });
      setRemoveSecrets([]);setStatus(next); setClientSecret(""); setNotice(next.enabled ? "Saved. Customers can now continue with Google." : "Saved. Google sign-in is turned off.");
    } catch (cause) { setError(failure(cause)); }
    finally { setSaving(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice("Copied to clipboard."); }
    catch { setError("Unable to copy. Select the URL to copy it manually."); }
  }

  return <section className="webhooks-page">
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className="head"><div><div className="admin-eyebrow">SETTINGS · CUSTOMER ACCOUNTS</div><h1>Google sign-in</h1><p className="muted">Let customers sign in or create an account with their Google account.</p></div></div>
    {error ? <div className="files-alert is-error" role="alert"><Activity size={18} /><span>{error}</span></div> : null}
    {notice ? <div className="files-alert is-success" role="status"><CheckCircle2 size={18} /><span>{notice}</span><button aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={16} /></button></div> : null}
    <div className="webhook-connection">
      <div className="webhook-connection-heading"><span className="webhook-icon"><LogIn size={19} /></span><div><strong>Google OAuth client</strong><small>Create a Web application client in Google Cloud Console → APIs &amp; Services → Credentials.</small></div>{status ? <span className={`webhook-badge ${status.enabled && status.ready ? "is-success" : "is-warning"}`}>{status.enabled && status.ready ? "Enabled" : status.ready ? "Configured · off" : "Setup required"}</span> : null}</div>
      <div className="field"><label>Authorized redirect URI</label><div className="webhook-url"><code>{status?.redirectUri ?? "…"}</code><button className="btn" type="button" aria-label="Copy redirect URI" disabled={!status} onClick={() => status && void copy(status.redirectUri)}><Copy size={15} /></button></div><p className="muted">Add this exact URI to the OAuth client. Local development and the live shop each need their own entry.</p></div>
      <form onSubmit={(event) => void save(event)}>
        <div className="field"><label htmlFor="google-client-id">Client ID</label><input id="google-client-id" className="input" autoComplete="off" spellCheck={false} placeholder="1234567890-abc.apps.googleusercontent.com" value={clientId} disabled={saving||status?.clientIdManaged} onChange={(event) => setClientId(event.target.value)} /></div>
        <CredentialField id="google-client-secret" label="Client secret" value={clientSecret} hint={status?.clientSecretHint} source={status?.credentialSources?.clientSecret} disabled={saving} removed={removeSecrets.includes('clientSecret')} onChange={setClientSecret} onRemove={remove=>setRemoveSecrets(current=>remove?[...current,'clientSecret']:current.filter(field=>field!=='clientSecret'))} />
        <label className="webhook-auto"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Show “Continue with Google” on the account page</label>
        <div className="webhook-config-footer"><span className="muted integration-note"><ShieldCheck size={14} /> The client secret is encrypted before it is stored and is never shown again.</span><button className="btn primary" disabled={saving || !status}>{saving ? "Saving…" : "Save settings"}</button></div>
      </form>
    </div>
  </section>;
}
