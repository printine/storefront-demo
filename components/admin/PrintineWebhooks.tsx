"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, ArrowLeft, ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, Copy, RefreshCw, Search, ShieldCheck, Webhook, X } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import { CredentialField } from './CredentialField';
import { WEBHOOK_OUTCOMES, type WebhookLog, type WebhookLogsResult } from "@/lib/webhook-logs";
import { DemoPrivateNotice, useAdminReadOnly } from "./AdminAccess";

const time = (value: number) => new Date(value * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const failure = (cause: unknown) => cause instanceof Error ? cause.message : "Could not load webhook logs.";
function ResultBadge({ log }: { log: WebhookLog }) {
  return <span className={`webhook-badge ${log.httpStatus < 300 ? "is-success" : "is-error"}`}>{WEBHOOK_OUTCOMES[log.outcome]}</span>;
}

export function PrintineWebhooks({ mode = "configuration" }: { mode?: "configuration" | "logs" }) {
  return useAdminReadOnly() ? <section><Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link><div className="head"><div><h1>{mode === "logs" ? "Webhook logs" : "Webhooks"}</h1><p className="muted">Printine fulfillment updates</p></div></div><DemoPrivateNotice title="Private integration details"><p>Signing secrets and delivery logs are hidden in this demo. Automatic refresh and synchronization are disabled.</p><p>Webhook endpoint: <code>/api/printine/webhook</code></p></DemoPrivateNotice></section> : <PrivatePrintineWebhooks mode={mode} />;
}

function PrivatePrintineWebhooks({ mode }: { mode: "configuration" | "logs" }) {
  const isLogs = mode === "logs";
  const [data, setData] = useState<WebhookLogsResult | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true); const [refresh, setRefresh] = useState(0);
  const [origin, setOrigin] = useState(""); const [query, setQuery] = useState(""); const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("result") === "processing_failed" ? "processing_failed" : ""); const [page, setPage] = useState(1); const [auto, setAuto] = useState(true);
  const [secret, setSecret] = useState(""); const [removeSecret,setRemoveSecret]=useState(false); const [saving, setSaving] = useState(false); const [detail, setDetail] = useState<WebhookLog | null>(null);
  useEffect(() => { const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 250); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    let active = true; const controller = new AbortController();
    adminRequest<WebhookLogsResult>(`/printine/webhooks?${new URLSearchParams({ result: filter, q: search, page: String(page), size: isLogs ? "25" : "5" })}`, { signal: controller.signal })
      .then((next) => { if (active) { setData(next); setError(""); } })
      .catch((cause) => { if (active) setError(failure(cause)); })
      .finally(() => { if (active) { setLoading(false); setOrigin(window.location.origin); } });
    return () => { active = false; controller.abort(); };
  }, [isLogs, filter, search, page, refresh]);
  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") setRefresh((value) => value + 1); }, 10000);
    return () => clearInterval(timer);
  }, [auto]);
  function reload() { setLoading(true); setRefresh((value) => value + 1); }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice("Copied to clipboard."); }
    catch { setError("Unable to copy. Select the URL to copy it manually."); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      await adminRequest("/printine/webhooks", removeSecret ? {method:"DELETE"} : { method: "POST", body: JSON.stringify({ signingSecret: secret.trim() }) });
      setSecret("");setRemoveSecret(false); setNotice(removeSecret ? "Signing secret removed." : "Signing secret saved on this server."); reload();
    } catch (cause) { setError(failure(cause)); }
    finally { setSaving(false); }
  }
  const url = `${origin}${data?.webhook.path ?? "/api/printine/webhook"}`;
  const latest = data?.summary.latestTest;
  const contents = <>
    {error ? <div className="files-alert is-error" role="alert"><Activity size={18} /><span>{error}</span></div> : null}
    {notice ? <div className="files-alert is-success" role="status"><CheckCircle2 size={18} /><span>{notice}</span><button aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={16} /></button></div> : null}
    {!isLogs ? <div className="webhook-connection">
      <div className="webhook-connection-heading"><span className="webhook-icon"><Webhook size={19} /></span><div><strong>Fulfillment status webhook</strong><small>{data?.webhook.appId ? `${data.webhook.appId} · ${data.webhook.environment === "development" ? "Sandbox" : data.webhook.environment}` : "Connect a Printine App to receive order events."}</small></div>{data ? <span className={`webhook-badge ${data.webhook.configured ? "is-success" : "is-warning"}`}>{data.webhook.configured ? "Signing secret configured" : "Setup required"}</span> : null}</div>
      <div className="webhook-url"><code>{url}</code><button className="btn" type="button" aria-label="Copy webhook URL" onClick={() => void copy(url)}><Copy size={15} /></button></div>
      <div className={`webhook-test ${latest?.outcome === "test" ? "is-success" : latest ? "is-error" : ""}`} role="status">
        {latest?.outcome === "test" ? <CheckCircle2 size={20} /> : <Activity size={20} />}
        <div><strong>{latest ? latest.outcome === "test" ? "Test passed · connection confirmed" : "Latest test was rejected" : "Waiting for a new test"}</strong><p>{latest ? `${time(latest.receivedAt)} · HTTP ${latest.httpStatus} · ${latest.message}` : "Send a test from Developer Center. Its result will appear here automatically. Earlier tests were not saved in this store."}</p></div>
      </div>
      <details className="webhook-secret"><summary>{data?.webhook.configured ? "Update signing secret" : "Configure signing secret"}</summary><p className="muted">Create an order-events webhook in Developer Center with the URL above, then save its signing secret here.</p><form onSubmit={(event) => void save(event)}><CredentialField id="webhook-signing-secret" label="Webhook signing secret" value={secret} source={data?.webhook.credentialSource ?? (data?.webhook.configured?'database':'none')} disabled={saving} removed={removeSecret} onChange={setSecret} onRemove={setRemoveSecret}/><div className="settings-save-actions"><button className="btn primary" disabled={saving || (!secret.trim()&&!removeSecret) || data?.webhook.credentialSource==='worker'}>{saving ? "Saving…" : "Save signing secret"}</button></div></form></details>
      <div className="webhook-config-footer"><label className="webhook-auto"><input type="checkbox" checked={auto} onChange={(event) => setAuto(event.target.checked)} /> Live refresh · 10s</label><Link className="btn" href="/admin/settings/webhooks/logs">View delivery logs <ArrowUpRight size={15} /></Link></div>
    </div> : null}
    {isLogs ? <div className="webhook-stats"><div><span>Received · last 24 hours</span><strong>{data?.summary.received ?? "—"}</strong></div><div><span>Accepted</span><strong>{data?.summary.accepted ?? "—"}</strong></div><div><span>Rejected / failed</span><strong>{data?.summary.rejected ?? "—"}</strong></div></div> : null}
    {isLogs ? <div className="box webhook-history" aria-busy={loading}>
      <div className="webhook-history-heading"><div><h3>Delivery history</h3><small>{`${data?.total ?? 0} matching requests · retained for 30 days, up to 5,000 records`}</small></div><label className="webhook-auto"><input type="checkbox" checked={auto} onChange={(event) => setAuto(event.target.checked)} /> Live refresh · 10s</label></div>
      <div className="webhook-tools"><label className="files-search"><Search size={16} /><input type="search" aria-label="Search webhook logs" placeholder="Search event, order or App ID…" value={query} onChange={(event) => setQuery(event.target.value)} /></label><select className="input" aria-label="Filter webhook results" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); setLoading(true); }}><option value="">All results</option><option value="test">Tests</option><option value="accepted">Accepted</option><option value="failed">Rejected / failed</option><option value="processing_failed">Processing failures</option></select></div>
      {data?.logs.length ? <div className="webhook-table-wrap"><table><thead><tr><th>Received</th><th>Event</th><th>Result</th><th>Signature</th><th>Order</th><th><span className="menus-sr-only">Details</span></th></tr></thead><tbody>{data.logs.map((log) => <tr key={log.id}>
        <td><strong>{time(log.receivedAt)}</strong><small>{log.durationMs} ms</small></td><td><strong>{log.isTest ? "Test delivery" : log.eventType || "Unverified request"}</strong><small>{log.eventId || "No verified event ID"}</small></td><td><ResultBadge log={log} /><small>HTTP {log.httpStatus}</small></td><td><span className={`webhook-signature ${log.signature === "verified" ? "is-verified" : ""}`}>{log.signature === "verified" ? <ShieldCheck size={14} /> : null}{log.signature === "verified" ? "Verified" : log.signature === "rejected" ? "Invalid / expired" : "Not checked"}</span></td><td>{log.orderId ? <Link href={`/admin/orders/${log.orderId}`}>{log.externalOrderId || "View order"}</Link> : log.externalOrderId || "—"}{log.orderVersion ? <small>Version {log.orderVersion}</small> : null}</td><td><button className="btn" aria-label={`View delivery ${log.eventId || log.id}`} onClick={() => setDetail(log)}><ArrowUpRight size={15} /></button></td>
      </tr>)}</tbody></table></div> : <div className="webhook-empty"><Webhook size={26} /><strong>{loading ? "Loading delivery history…" : "No received deliveries"}</strong><p>{filter || search ? "Try another filter or search." : "Send a new test from Developer Center to confirm this endpoint."}</p></div>}
      {data && data.total > data.pageSize ? <div className="webhook-pagination"><span>Page {data.page} of {Math.ceil(data.total / data.pageSize)}</span><button className="btn" aria-label="Previous page" disabled={loading || data.page <= 1} onClick={() => { setPage(data.page - 1); setLoading(true); }}><ChevronLeft size={15} /></button><button className="btn" aria-label="Next page" disabled={loading || data.page * data.pageSize >= data.total} onClick={() => { setPage(data.page + 1); setLoading(true); }}><ChevronRight size={15} /></button></div> : null}
    </div> : null}
    <p className="webhook-help">Manage endpoints and send tests in Developer Center. These logs show what this store received. Tests do not change orders.</p>
    {detail ? <DeliveryDialog log={detail} close={() => setDetail(null)} /> : null}
  </>;
  return <section className="webhooks-page"><Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link><div className="head"><div><div className="admin-eyebrow">SETTINGS · PRINTINE</div><h1>{isLogs ? "Webhook logs" : "Webhooks"}</h1><p className="muted">{isLogs ? "Follow each delivery from signature verification to order processing." : "Configure fulfillment updates and confirm your connection with a test."}</p></div><div className="webhook-page-actions">{isLogs ? <Link className="btn" href="/admin/settings/webhooks">Webhook configuration</Link> : null}<button className="btn" disabled={loading} onClick={reload}><RefreshCw size={15} /> {loading ? "Refreshing…" : isLogs ? "Refresh logs" : "Refresh status"}</button></div></div>{contents}</section>;
}
function DeliveryDialog({ log, close }: { log: WebhookLog; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; if (dialog && !dialog.open) dialog.showModal(); }, []);
  return <dialog ref={ref} className="menu-dialog webhook-dialog" aria-labelledby="webhook-detail-title" onClose={close} onClick={(event) => { if (event.target === event.currentTarget) close(); }}><header className="menu-dialog-head"><h2 id="webhook-detail-title">Delivery details</h2><button className="btn" aria-label="Close delivery details" onClick={close}><X size={16} /></button></header><div className="menu-dialog-body"><div className="webhook-detail-result"><ResultBadge log={log} /><strong>HTTP {log.httpStatus}</strong></div><p>{log.message}</p><dl>
    <dt>Received</dt><dd>{time(log.receivedAt)} · {log.durationMs} ms</dd><dt>Signature</dt><dd>{log.signature === "verified" ? "Verified" : log.signature === "rejected" ? "Invalid or expired" : "Not checked"}</dd><dt>Event</dt><dd>{log.eventType || "—"}{log.isTest ? " · Test" : ""}</dd><dt>Event ID</dt><dd><code>{log.eventId || "—"}</code></dd><dt>App / environment</dt><dd>{log.appId || "Not configured"} / {log.environment || "—"}</dd><dt>Shop order</dt><dd>{log.orderId ? <Link href={`/admin/orders/${log.orderId}`}>{log.externalOrderId || "View order"}</Link> : log.externalOrderId || "—"}</dd><dt>Printine order</dt><dd><code>{log.printineOrderId || "—"}</code></dd><dt>Order version</dt><dd>{log.orderVersion ?? "—"}</dd><dt>Result code</dt><dd><code>{log.code}</code></dd><dt>Delivery record</dt><dd><code>{log.id}</code></dd>
  </dl><p className="muted">Signing secrets, signature headers and customer payloads are not stored in delivery logs.</p></div><footer className="menu-dialog-actions"><button className="btn" onClick={close}>Close</button></footer></dialog>;
}
