"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminRequest } from "@/lib/admin/auth-client";

type Status = { connected: boolean; keySuffix?: string; appId?: string; workspaceId?: string; environment?: string; scopes?: string[]; verifiedAt?: number; apiBaseUrl: string };

export function PrintineConnection() {
  const [status, setStatus] = useState<Status | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => { adminRequest<Status>("/printine/connection").then(setStatus).catch((cause) => setError(cause.message)); }, []);

  async function connect() {
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await adminRequest<Status>("/printine/connection", { method: "POST", body: JSON.stringify({ action: "connect", apiKey: key }) });
      setStatus(next); setKey(""); setMessage("API key verified and connected.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Connection failed."); }
    finally { setBusy(false); }
  }

  async function verify() {
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await adminRequest<Status>("/printine/connection", { method: "POST", body: JSON.stringify({ action: "verify" }) });
      setStatus(next); setMessage("The connected API key is valid.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Verification failed."); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!window.confirm("Disconnect this Printine App? Connected products will stop showing until you reconnect.")) return;
    setBusy(true); setError(""); setMessage("");
    try { setStatus(await adminRequest<Status>("/printine/connection", { method: "DELETE" })); setMessage("Printine App disconnected."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Disconnect failed."); }
    finally { setBusy(false); }
  }

  return <div className="box">
    <h3>Printine Developer Center</h3>
    <p className="muted">Connect an App API key to browse published models and designer products. The key stays on this server.</p>
    {status?.connected ? <div className="printine-connection__status">
      <b>Connected · {status.environment}</b>
      <span>App {status.appId} · Workspace {status.workspaceId}</span>
      <span>Key ending in ••••{status.keySuffix}</span>
      <span>Scopes: {status.scopes?.join(", ") || "none"}</span>
      <span>Public editor assets: {status.scopes?.includes("assets:read") ? "Enabled · assets:read" : "Unavailable · assets:read required"}</span>
      {!status.scopes?.includes("assets:read") ? <p role="status" className="muted">To enable fonts, shapes and clipart, Rotate the key in Developer Center with POD editor assets selected, then update this shop&apos;s key. Each App/environment has at most one active key; rotation immediately revokes the old key. Product read scopes do not include asset access.</p> : null}
      <span>Last verified: {status.verifiedAt ? new Date(status.verifiedAt * 1000).toLocaleString() : "—"}</span>
      <div className="printine-connection__actions"><button type="button" className="btn" disabled={busy} onClick={verify}>Verify again</button><Link className="btn primary" href="/admin/products/import">Browse products ↗</Link><button type="button" className="btn" disabled={busy} onClick={remove}>Disconnect</button></div>
    </div> : <p className="muted">No API key connected.</p>}
    <div className="field"><label htmlFor="printine-api-key">{status?.connected ? "Replace API key" : "App API key"}</label><input id="printine-api-key" className="input" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(event) => setKey(event.target.value)} placeholder="Paste a server-side App key" /></div>
    <button type="button" className="btn primary" disabled={busy || !key.trim()} onClick={connect}>{busy ? "Checking…" : status?.connected ? "Verify and replace key" : "Verify and connect"}</button>
    <p className="muted">Gateway: {status?.apiBaseUrl || "https://api.printine.dev"} · Needs models:read or designs:read. Create or rotate keys in Developer Center.</p>
    {message ? <p role="status" className="printine-connection__success">{message}</p> : null}
    {error ? <p role="alert" className="err">{error}</p> : null}
  </div>;
}
