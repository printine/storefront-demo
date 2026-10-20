export const printineFundingLabels: Record<string, string> = { legacy: "Historical order · not charged", awaiting_quote: "Awaiting fulfillment quote", awaiting_payment: "Awaiting Printine payment", awaiting_funds: "Awaiting account funds", reserved: "Funds reserved", captured: "Paid to Printine · Sandbox", voided: "Funding cancelled" };
export type PrintineFunding = { simulation: true; mode?: "manual" | "automatic"; status: string; review_required: boolean; currency: string | null; required_minor: number | null; reserved_minor: number | null; captured_minor: number | null; refunded_minor: number | null; version: number | null };
export function readPrintineFunding(receipt: unknown): PrintineFunding | null {
  if (!receipt || typeof receipt !== "object") return null;
  const f = (receipt as { funding?: PrintineFunding }).funding;
  if (!f || f.simulation !== true || !Object.hasOwn(printineFundingLabels, f.status) || typeof f.review_required !== "boolean" || (f.currency !== null && (typeof f.currency !== "string" || !/^[A-Z]{3}$/.test(f.currency)))) return null;
  for (const key of ["required_minor", "reserved_minor", "captured_minor", "refunded_minor"] as const) if (f[key] !== null && (!Number.isSafeInteger(f[key]) || Number(f[key]) < 0)) return null;
  if (f.version !== null && (!Number.isSafeInteger(f.version) || f.version < 1)) return null;
  if (f.mode !== undefined && f.mode !== "manual" && f.mode !== "automatic") return null;
  return { simulation: true, ...(f.mode ? { mode: f.mode } : {}), status: f.status, review_required: f.review_required, currency: f.currency, required_minor: f.required_minor, reserved_minor: f.reserved_minor, captured_minor: f.captured_minor, refunded_minor: f.refunded_minor, version: f.version };
}
