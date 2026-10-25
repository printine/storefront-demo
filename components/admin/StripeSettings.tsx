"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Activity, ArrowLeft, CheckCircle2, Copy, CreditCard, ShieldCheck, X } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";

type Status = { enabled: boolean; ready: boolean; secretKeyHint: string | null; webhookSecretHint: string | null; webhookUrl: string; updatedAt: number | null };
const failure = (cause: unknown) => cause instanceof Error ? cause.message : "Could not load Stripe settings.";

export function StripeSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");

  useEffect(() => {
    adminRequest<Status>("/settings/stripe")
      .then((next) => { setStatus(next); setEnabled(next.enabled); })
      .catch((cause) => setError(failure(cause)));
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const next = await adminRequest<Status>("/settings/stripe", { method: "PUT", body: JSON.stringify({ enabled,
        ...(secretKey.trim() ? { secretKey: secretKey.trim() } : {}), ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}) }) });
      setStatus(next); setSecretKey(""); setWebhookSecret("");
      setNotice(next.enabled ? "Saved. Checkout now collects test payments with Stripe." : "Saved. Checkout stays a demo without payment.");
    } catch (cause) { setError(failure(cause)); }
    finally { setSaving(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice("Copied to clipboard."); }
    catch { setError("Unable to copy. Select the URL to copy it manually."); }
  }

  return <section className="webhooks-page">
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className="head"><div><div className="admin-eyebrow">SETTINGS · PAYMENTS</div><h1>Stripe payments</h1><p className="muted">Send shoppers to Stripe Checkout to pay. Only Stripe sandbox (test mode) keys are accepted, so no real cards are charged.</p></div></div>
    {error ? <div className="files-alert is-error" role="alert"><Activity size={18} /><span>{error}</span></div> : null}
    {notice ? <div className="files-alert is-success" role="status"><CheckCircle2 size={18} /><span>{notice}</span><button aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={16} /></button></div> : null}
    <div className="webhook-connection">
      <div className="webhook-connection-heading"><span className="webhook-icon"><CreditCard size={19} /></span><div><strong>Stripe sandbox</strong><small>Find the keys in the Stripe Dashboard → Developers, with your sandbox selected.</small></div>{status ? <span className={`webhook-badge ${status.enabled && status.ready ? "is-success" : "is-warning"}`}>{status.enabled && status.ready ? "Enabled · test mode" : status.ready ? "Configured · off" : "Setup required"}</span> : null}</div>
      <div className="field"><label>Webhook endpoint</label><div className="webhook-url"><code>{status?.webhookUrl ?? "…"}</code><button className="btn" type="button" aria-label="Copy webhook endpoint" disabled={!status} onClick={() => status && void copy(status.webhookUrl)}><Copy size={15} /></button></div><p className="muted">Add this endpoint in Stripe → Developers → Webhooks with the events <code>checkout.session.completed</code>, <code>checkout.session.expired</code>, <code>checkout.session.async_payment_succeeded</code> and <code>checkout.session.async_payment_failed</code>. For local development, run <code>stripe listen --forward-to localhost:3020/api/stripe/webhook</code> and use the signing secret it prints.</p></div>
      <form onSubmit={(event) => void save(event)}>
        <div className="field"><label htmlFor="stripe-secret-key">Secret key</label><input id="stripe-secret-key" className="input" type="password" autoComplete="off" spellCheck={false} placeholder={status?.secretKeyHint ? `Saved ${status.secretKeyHint} · leave blank to keep` : "sk_test_… or rk_test_…"} value={secretKey} onChange={(event) => setSecretKey(event.target.value)} /></div>
        <div className="field"><label htmlFor="stripe-webhook-secret">Webhook signing secret</label><input id="stripe-webhook-secret" className="input" type="password" autoComplete="off" spellCheck={false} placeholder={status?.webhookSecretHint ? `Saved ${status.webhookSecretHint} · leave blank to keep` : "whsec_…"} value={webhookSecret} onChange={(event) => setWebhookSecret(event.target.value)} /></div>
        <label className="webhook-auto"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Collect payment with Stripe at checkout</label>
        <div className="webhook-config-footer"><span className="muted integration-note"><ShieldCheck size={14} /> Keys are encrypted before they are stored and are never shown again. Orders are sent for production only after Stripe confirms payment.</span><button className="btn primary" disabled={saving || !status}>{saving ? "Saving…" : "Save settings"}</button></div>
      </form>
    </div>
  </section>;
}
