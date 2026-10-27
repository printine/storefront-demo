"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminRequest } from "@/lib/admin/auth-client";
import { invalidateSidebarWalletBalance } from "@/lib/admin/sidebar-wallet";
import { useAdminCanWrite, useAdminReadOnly } from "./AdminAccess";

type Status = { connected: boolean; keySuffix?: string; appId?: string; workspaceId?: string; environment?: string; scopes?: string[]; verifiedAt?: number; configured?:boolean;credentialSource?:"worker"|"database"|"none"; apiBaseUrl: string };

function environmentLabel(environment?: string) {
  if (environment === "development" || environment === "sandbox") return "Sandbox";
  if (environment === "live" || environment === "production") return "Production";
  return environment || "Unavailable";
}

export function PrintineConnection() {
  const canWrite = useAdminCanWrite();
  const readOnly = useAdminReadOnly();
  const [status, setStatus] = useState<Status | null>(null);
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    adminRequest<Status>("/printine/connection")
      .then((next) => { if (active) setStatus(next); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load the connection."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function connect() {
    if (!canWrite || readOnly || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await adminRequest<Status>("/printine/connection", { method: "POST", body: JSON.stringify({ action: "connect", apiKey: key }) });
      invalidateSidebarWalletBalance(); setStatus(next); setKey(""); setReplacing(false); setMessage("API key verified and connected.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Connection failed."); }
    finally { setBusy(false); }
  }

  async function verify() {
    if (!canWrite || readOnly || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await adminRequest<Status>("/printine/connection", { method: "POST", body: JSON.stringify({ action: "verify" }) });
      invalidateSidebarWalletBalance(); setStatus(next); setMessage("The connected API key is valid.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Verification failed."); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!canWrite || readOnly || busy) return;
    if (!window.confirm("Disconnect this Printine App? Connected products will stop showing until you reconnect.")) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await adminRequest<Status>("/printine/connection", { method: "DELETE" });
      invalidateSidebarWalletBalance(); setStatus(next);
      setKey(""); setReplacing(false); setMessage("Printine App disconnected.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Disconnect failed."); }
    finally { setBusy(false); }
  }

  return <div className="box api-connection" aria-busy={busy || loading}>
    <div className="api-connection-heading"><h2>Connection details</h2>{status ? <span className={`api-connection-state ${status.connected ? "is-connected" : ""}`}>{status.connected ? "Connected" : status.configured ? "Configured · verify connection" : "Disconnected"}</span> : null}</div>
    {loading ? <p className="muted" role="status">Loading connection…</p> : null}
    {status ? <>
      <dl className="api-connection-details">
        <div><dt>Environment</dt><dd>{status.connected ? <span className={`wallet-environment ${status.environment === "live" || status.environment === "production" ? "is-production" : ""}`}>{environmentLabel(status.environment)}</span> : "—"}</dd></div>
        <div><dt>App ID</dt><dd><code>{status.appId || "—"}</code></dd></div>
        <div><dt>Workspace ID</dt><dd><code>{status.workspaceId || "—"}</code></dd></div>
        <div><dt>API key</dt><dd>{status.credentialSource === "worker" ? "Configured · Managed by deployment" : status.connected ? readOnly ? "Hidden in demo" : <span>Configured · Encrypted database · <code>••••••••{status.keySuffix}</code></span> : "Not configured"}</dd></div>
        <div><dt>API scopes</dt><dd>{status.scopes?.length ? <ul className="api-scope-list">{status.scopes.map((scope) => <li key={scope}><code>{scope}</code></li>)}</ul> : "None"}</dd></div>
        <div><dt>Last verified</dt><dd>{status.verifiedAt ? new Date(status.verifiedAt * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—"}</dd></div>
        <div><dt>Gateway</dt><dd><code>{status.apiBaseUrl}</code></dd></div>
      </dl>
      {status.connected && !status.scopes?.includes("assets:read") ? <p role="status" className="api-connection-note">Fonts, shapes, and clipart require <code>assets:read</code>. Rotate the key in Developer Center with POD editor assets selected, then replace it here. Rotation immediately revokes the previous key.</p> : null}
      {(status.connected || status.credentialSource === "worker") && canWrite && !readOnly ? <div className="api-connection-actions">
        <button type="button" className="btn" disabled={busy} onClick={verify}>{busy ? "Checking…" : "Verify connection"}</button>
        {status.credentialSource !== "worker" ? <><button type="button" className="btn primary" disabled={busy || replacing} onClick={() => { setReplacing(true); setMessage(""); setError(""); }}>Replace API key</button>
        <button type="button" className="btn" disabled={busy} onClick={remove}>Disconnect</button></> : <span className="muted">Replace or remove this key through deployment configuration.</span>}
        <Link className="text-link" href="/admin/products/import">Browse products ↗</Link>
      </div> : null}
      {canWrite && !readOnly && status.credentialSource !== "worker" && (!status.connected || replacing) ? <form className="api-key-form" onSubmit={(event) => { event.preventDefault(); void connect(); }}>
        <div className="field"><label htmlFor="printine-api-key">{status.connected ? "New API key" : "App API key"}</label><input id="printine-api-key" className="input" type="password" autoComplete="new-password" autoCapitalize="none" spellCheck={false} value={key} disabled={busy} onChange={(event) => setKey(event.target.value)} placeholder="Paste an App API key" required /></div>
        <p className="muted">The key is stored encrypted on the server. Needs <code>models:read</code> or <code>designs:read</code>.</p>
        {status.connected ? <p className="api-connection-note">A key from another App, workspace, or environment moves connected products to draft. Create or rotate keys in Developer Center.</p> : null}
        <div className="api-key-form-actions">{status.connected ? <button type="button" className="btn" disabled={busy} onClick={() => { setReplacing(false); setKey(""); setError(""); }}>Cancel</button> : null}<button type="submit" className="btn primary" disabled={busy || !key.trim()}>{busy ? "Checking…" : status.connected ? "Verify and replace key" : "Verify and connect"}</button></div>
      </form> : null}
      {!canWrite || readOnly ? <p className="muted">{readOnly ? "Credentials are hidden in the read-only demo." : "Owner or admin access is required to manage the API connection."}</p> : null}
    </> : null}
    {message ? <p role="status" className="printine-connection__success">{message}</p> : null}
    {error ? <p role="alert" className="err">{error}</p> : null}
    {!loading && !status ? <button className="btn" type="button" onClick={() => window.location.reload()}>Reload connection</button> : null}
  </div>;
}
