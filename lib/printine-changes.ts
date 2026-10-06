export const printineChangeLabels: Record<string, string> = {
  pending_review: "Awaiting fulfillment review", awaiting_confirmation: "Your confirmation required",
  awaiting_provider: "Awaiting Sandbox execution confirmation", needs_attention: "Needs reconciliation",
  applied: "Change applied", rejected: "Request declined", withdrawn: "Request withdrawn",
};
export type PrintineChange = {
  id: string; type: "cancel_items" | "change_recipient"; status: string; request_version: number; order_version: number;
  reason: string; result_reason: string | null; items: { item_id: string; quantity: number }[] | null;
  recipient?: Record<string, string>; simulation: true; settlement: "not_applicable";
  proposal: { version: number; fee_minor: number | null; currency: string; expires_at: string; confirmed: boolean; items: { item_id: string; quantity: number }[] | null } | null;
};
export type PrintineChangeSummary = { active: { id: string; type: string; status: string; request_version: number } | null; latest: { id: string; type: string; status: string; request_version: number } | null; recipient_version: number };
export function readPrintineChanges(receipt: unknown): PrintineChangeSummary | null {
  if (!receipt || typeof receipt !== "object") return null;
  const summary = (receipt as { change_summary?: unknown }).change_summary;
  if (!summary || typeof summary !== "object") return null;
  const s = summary as PrintineChangeSummary;
  if (!Number.isSafeInteger(s.recipient_version) || s.recipient_version < 0) return null;
  for (const v of [s.active, s.latest]) if (v !== null && (!v || typeof v.id !== "string" || v.id.length > 100 || !["cancel_items", "change_recipient"].includes(v.type) || !Object.hasOwn(printineChangeLabels, v.status) || !Number.isSafeInteger(v.request_version) || v.request_version < 1)) return null;
  const minimal = (v: NonNullable<PrintineChangeSummary["active"]> | null) => v ? { id: v.id, type: v.type, status: v.status, request_version: v.request_version } : null;
  return { active: minimal(s.active), latest: minimal(s.latest), recipient_version: s.recipient_version };
}
