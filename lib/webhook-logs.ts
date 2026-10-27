export type WebhookOutcome = "test" | "applied" | "queued" | "duplicate" | "stale" | "rejected" | "failed";
export type WebhookSignature = "verified" | "rejected" | "not_checked";
export type WebhookLog = {
  id: string; receivedAt: number; durationMs: number; httpStatus: number;
  outcome: WebhookOutcome; signature: WebhookSignature; code: string; message: string;
  appId: string | null; environment: string | null;
  eventId: string | null; eventType: string | null; isTest: boolean;
  orderId: string | null; externalOrderId: string | null; printineOrderId: string | null;
  orderVersion: number | null;
};
export type WebhookLogsResult = {
  logs: WebhookLog[]; total: number; page: number; pageSize: number;
  summary: { received: number; accepted: number; rejected: number; latestTest: WebhookLog | null };
  webhook: { credentialSource?: "worker" | "database" | "none"; configured: boolean; path: string; appId: string | null; environment: string | null };
};
export const WEBHOOK_OUTCOMES: Record<WebhookOutcome, string> = {
  test: "Test passed", applied: "Order updated", queued: "Queued", duplicate: "Duplicate",
  stale: "Older version", rejected: "Rejected", failed: "Processing failed",
};
