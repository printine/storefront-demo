import { safeQueueAdminNotification } from "./email-outbox";
import { randomUUID } from "node:crypto";
import { getDb } from "./db";
import { deploymentSecret } from "./credential-bindings";
import { connectionStatus } from "./printine";
import type { WebhookLog, WebhookLogsResult } from "@/lib/webhook-logs";

export const MAX_WEBHOOK_BYTES = 20000;
const RETENTION_SECONDS = 30 * 86400;
const MAX_LOGS = 5000;
export type WebhookLogContext = Omit<WebhookLog, "id" | "receivedAt" | "durationMs">;
const timestamp = () => Math.floor(Date.now() / 1000);

export function webhookLogContext(): WebhookLogContext {
  const config = getDb().prepare("SELECT app_id,environment FROM printine_webhook_settings WHERE id=1").get() as { app_id: string; environment: string } | undefined;
  return { appId: config?.app_id ?? null, environment: config?.environment ?? null,
    httpStatus: 500, outcome: "failed", signature: "not_checked", code: "processing_failed",
    message: "The event could not be processed. Retry the delivery from Developer Center.",
    eventId: null, eventType: null, isTest: false, orderId: null, externalOrderId: null,
    printineOrderId: null, orderVersion: null };
}
// Store delivery metadata only. Never copy payloads, signatures, credentials or customer data.
export function recordWebhookLog(context: WebhookLogContext, startedAt: number) {
  const db = getDb(); const receivedAt = Math.floor(startedAt / 1000);
  db.prepare(`INSERT INTO printine_webhook_logs (id,received_at,duration_ms,http_status,outcome,signature,code,message,
    app_id,environment,event_id,event_type,is_test,order_id,external_order_id,printine_order_id,order_version)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), receivedAt, Math.max(0, Date.now() - startedAt),
    context.httpStatus, context.outcome, context.signature, context.code, context.message,
    context.appId, context.environment, context.eventId, context.eventType, Number(context.isTest),
    context.orderId, context.externalOrderId, context.printineOrderId, context.orderVersion);
  if (context.signature === "verified" && !context.isTest && context.httpStatus >= 500) safeQueueAdminNotification("webhook_failure", context.eventId ?? context.orderId ?? context.code, "A verified fulfillment event needs attention.", "/admin/settings/webhooks/logs?result=processing_failed");
  pruneWebhookLogs();
}
function pruneWebhookLogs() {
  const db = getDb();
  // Receipt retention is independent of fulfillment event deduplication and order history.
  db.prepare("DELETE FROM printine_webhook_logs WHERE received_at < ?").run(timestamp() - RETENTION_SECONDS);
  db.exec(`DELETE FROM printine_webhook_logs WHERE id IN (
    SELECT id FROM printine_webhook_logs ORDER BY received_at DESC,rowid DESC LIMIT -1 OFFSET ${MAX_LOGS})`);
}
export function recordWebhookBodyFailure(tooLarge: boolean, startedAt: number) {
  recordWebhookLog({ ...webhookLogContext(), httpStatus: tooLarge ? 413 : 400, outcome: "rejected",
    code: tooLarge ? "payload_too_large" : "body_unreadable",
    message: tooLarge ? "Webhook payload exceeds 20 KB." : "The request body could not be read." }, startedAt);
}
type LogRow = {
  id: string; received_at: number; duration_ms: number; http_status: number;
  outcome: WebhookLog["outcome"]; signature: WebhookLog["signature"]; code: string; message: string;
  app_id: string | null; environment: string | null; event_id: string | null; event_type: string | null;
  is_test: number; order_id: string | null; external_order_id: string | null;
  printine_order_id: string | null; order_version: number | null;
};
function serialize(row: LogRow): WebhookLog {
  return { id: row.id, receivedAt: row.received_at, durationMs: row.duration_ms, httpStatus: row.http_status,
    outcome: row.outcome, signature: row.signature, code: row.code, message: row.message,
    appId: row.app_id, environment: row.environment, eventId: row.event_id, eventType: row.event_type,
    isTest: Boolean(row.is_test), orderId: row.order_id, externalOrderId: row.external_order_id,
    printineOrderId: row.printine_order_id, orderVersion: row.order_version };
}
export function listWebhookLogs(params: URLSearchParams): WebhookLogsResult {
  pruneWebhookLogs();
  const db = getDb(); const where: string[] = []; const args: (string | number)[] = [];
  const filter = params.get("result");
  if (filter === "accepted") where.push("http_status BETWEEN 200 AND 299");
  if (filter === "failed") where.push("http_status >= 400");
  if (filter === "processing_failed") { where.push("signature='verified' AND is_test=0 AND http_status>=500 AND received_at>=? AND NOT EXISTS (SELECT 1 FROM printine_webhook_logs ok WHERE ok.event_id=printine_webhook_logs.event_id AND ok.http_status BETWEEN 200 AND 299 AND ok.rowid>printine_webhook_logs.rowid)"); args.push(Math.floor(Date.now()/1000)-604800); }
  if (filter === "test") where.push("is_test=1");
  const query = (params.get("q") || "").trim().slice(0, 100);
  if (query) {
    where.push("(event_id LIKE ? ESCAPE '\\' OR event_type LIKE ? ESCAPE '\\' OR external_order_id LIKE ? ESCAPE '\\' OR app_id LIKE ? ESCAPE '\\')");
    const like = `%${query.replace(/[\\%_]/g, "\\$&")}%`; args.push(like, like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (db.prepare(`SELECT COUNT(*) AS total FROM printine_webhook_logs ${clause}`).get(...args) as { total: number }).total;
  const pageSize = params.get("size") === "5" ? 5 : 25;
  const requested = Number(params.get("page") || 1);
  const page = Math.min(Math.max(1, Math.ceil(total / pageSize)), Number.isSafeInteger(requested) && requested > 0 ? requested : 1);
  const rows = db.prepare(`SELECT * FROM printine_webhook_logs ${clause} ORDER BY received_at DESC,rowid DESC LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize) as LogRow[];
  const stats = db.prepare(`SELECT COUNT(*) AS received,
    COALESCE(SUM(http_status BETWEEN 200 AND 299),0) AS accepted,
    COALESCE(SUM(http_status >= 400),0) AS rejected FROM printine_webhook_logs WHERE received_at >= ?`).get(timestamp() - 86400) as { received: number; accepted: number; rejected: number };
  const connection = connectionStatus();
  const config = db.prepare("SELECT app_id,environment,updated_at FROM printine_webhook_settings WHERE id=1").get() as { app_id: string; environment: string; updated_at: number } | undefined;
  const managed=Boolean(deploymentSecret("PRINTINE_WEBHOOK_SECRET"));
  const configured = managed?connection.connected:Boolean(connection.connected && config && config.app_id === connection.appId && config.environment === connection.environment);
  const latest = configured && config ? db.prepare("SELECT * FROM printine_webhook_logs WHERE is_test=1 AND app_id=? AND environment=? AND received_at >= ? ORDER BY received_at DESC,rowid DESC LIMIT 1").get(config!.app_id, config!.environment, config!.updated_at) as LogRow | undefined : undefined;
  return { logs: rows.map(serialize), total, page, pageSize,
    summary: { ...stats, latestTest: latest ? serialize(latest) : null },
    webhook: { credentialSource: managed?"worker" as const:config?"database" as const:"none" as const, configured, path: "/api/printine/webhook", appId: connection.appId ?? null, environment: connection.environment ?? null } };
}
