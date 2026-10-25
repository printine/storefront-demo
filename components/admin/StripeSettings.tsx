"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Activity, ArrowLeft, CheckCircle2, Copy, CreditCard, ShieldCheck, X } from "lucide-react";
import { CredentialField } from "./CredentialField";
import { adminRequest } from "@/lib/admin/auth-client";
import styles from "./StripeSettings.module.css";

type Status = { enabled: boolean; ready: boolean; secretKeyHint: string | null; webhookSecretHint: string | null; webhookUrl: string; updatedAt: number | null; credentialSources?: Record<string,"worker"|"database"|"none"> };
const failure = (cause: unknown) => cause instanceof Error ? cause.message : "Could not load Stripe settings.";
const checkoutEvents = ["checkout.session.completed", "checkout.session.expired", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed"];
const financialEvents = ["charge.succeeded", "charge.updated", "charge.refunded", "refund.created", "charge.refund.updated", "refund.updated", "refund.failed", "charge.dispute.created", "charge.dispute.closed"];
function displayEndpoint(value?: string) {
  if (value) {
    try {
      const url = new URL(value);
      const loopback = url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname === "[::1]" || url.hostname === "0.0.0.0" || /^127\./.test(url.hostname);
      if (url.protocol === "https:" && !loopback) return url.origin + url.pathname;
    } catch { /* Show the stable route until a public URL is available. */ }
  }
  return "/api/stripe/webhook";
}


export function StripeSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [removeSecrets,setRemoveSecrets]=useState<string[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");

  useEffect(() => {
    adminRequest<Status>("/settings/stripe")
      .then((next) => { setRemoveSecrets([]);setStatus(next); setEnabled(next.enabled); })
      .catch((cause) => setError(failure(cause)));
  }, []);

  const endpoint = displayEndpoint(status?.webhookUrl);
  const pathOnly = endpoint.startsWith("/");

  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const next = await adminRequest<Status>("/settings/stripe", { method: "PUT", body: JSON.stringify({ enabled, removeSecrets,
        ...(secretKey.trim() ? { secretKey: secretKey.trim() } : {}), ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}) }) });
      setRemoveSecrets([]);setStatus(next); setSecretKey(""); setWebhookSecret("");
      setNotice(next.enabled ? "Saved. Checkout now collects test payments with Stripe." : "Saved. Checkout stays a demo without payment.");
    } catch (cause) { setError(failure(cause)); }
    finally { setSaving(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice("Copied to clipboard."); }
    catch { setError("Unable to copy. Select the endpoint text to copy it manually."); }
  }

  return <section className="webhooks-page">
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className="head"><div><div className="admin-eyebrow">SETTINGS · PAYMENTS</div><h1>Stripe payments</h1><p className="muted">Send shoppers to Stripe Checkout to pay. Only Stripe sandbox (test mode) keys are accepted, so no real cards are charged.</p></div></div>
    {error ? <div className="files-alert is-error" role="alert"><Activity size={18} /><span>{error}</span></div> : null}
    {notice ? <div className="files-alert is-success" role="status"><CheckCircle2 size={18} /><span>{notice}</span><button aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={16} /></button></div> : null}
    <div className="webhook-connection">
      <div className="webhook-connection-heading"><span className="webhook-icon"><CreditCard size={19} /></span><div><strong>Stripe sandbox</strong><small>Use a test secret key and webhook signing secret from the same Stripe sandbox.</small></div>{status ? <span className={`webhook-badge ${status.enabled && status.ready ? "is-success" : "is-warning"}`}>{status.enabled && status.ready ? "Enabled · test mode" : status.ready ? "Configured · off" : "Setup required"}</span> : null}</div>
      <div className={`field ${styles.webhookSetup}`}>
        <label>Webhook endpoint</label>
        <div className="webhook-url"><code>{endpoint}</code><button className="btn" type="button" aria-label={pathOnly ? "Copy webhook path" : "Copy webhook endpoint"} disabled={!status} onClick={() => void copy(endpoint)}><Copy size={15} /></button></div>
        {pathOnly ? <p className={styles.endpointHint}>Use your deployed HTTPS store URL followed by this path when registering the endpoint.</p> : null}
        <ol className={styles.steps}>
          <li>In your Stripe sandbox, open <a href="https://dashboard.stripe.com/webhooks" target="_blank" rel="noopener noreferrer">Workbench → Webhooks ↗</a> and add an event destination. Choose <strong>Your account</strong> and <strong>Snapshot</strong> events.</li>
          <li>Choose <strong>Webhook endpoint</strong>, enter {pathOnly ? "your public HTTPS endpoint URL" : "the endpoint above"}, and select these Checkout events:
            <div className={styles.events}>{checkoutEvents.map(event => <code key={event}>{event}</code>)}</div>
            <details className={styles.financialEvents}><summary>Additional events for refunds and financial reporting</summary><p>Include these events to refresh recorded fees, refunds and disputes.</p><div className={styles.events}>{financialEvents.map(event => <code key={event}>{event}</code>)}</div></details>
          </li>
          <li>Copy the destination’s <strong>Signing secret</strong> (<code>whsec_…</code>) into <strong>Webhook signing secret</strong> below. Enter your sandbox API key in <strong>Secret key</strong>, then enable payments and save.</li>
        </ol>
        <p className={styles.localHelp}>Testing locally? <a href="https://docs.stripe.com/webhooks#test-webhook" target="_blank" rel="noopener noreferrer">Follow the Stripe CLI guide ↗</a> and use the signing secret provided by that listener.</p>
      </div>
      <form onSubmit={(event) => void save(event)}>
        <CredentialField id="stripe-secret-key" label="Secret key" value={secretKey} hint={status?.secretKeyHint} source={status?.credentialSources?.secretKey} disabled={saving} removed={removeSecrets.includes('secretKey')} onChange={setSecretKey} onRemove={remove=>setRemoveSecrets(current=>remove?[...current,'secretKey']:current.filter(field=>field!=='secretKey'))} />
        <CredentialField id="stripe-webhook-secret" label="Webhook signing secret" value={webhookSecret} hint={status?.webhookSecretHint} source={status?.credentialSources?.webhookSecret} disabled={saving} removed={removeSecrets.includes('webhookSecret')} onChange={setWebhookSecret} onRemove={remove=>setRemoveSecrets(current=>remove?[...current,'webhookSecret']:current.filter(field=>field!=='webhookSecret'))} />
        <label className="webhook-auto"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Collect payment with Stripe at checkout</label>
        <div className="webhook-config-footer"><span className="muted integration-note"><ShieldCheck size={14} /> Keys are encrypted before they are stored and are never shown again. Orders are sent for production only after Stripe confirms payment.</span><button className="btn primary" disabled={saving || !status}>{saving ? "Saving…" : "Save settings"}</button></div>
      </form>
    </div>
  </section>;
}
