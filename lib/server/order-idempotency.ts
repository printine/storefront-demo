import { createHash } from "node:crypto";

type CheckoutRequest = { cart: unknown; quoteId: unknown; email: unknown; address: unknown };

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function checkoutRequestFingerprint(input: CheckoutRequest): string {
  return createHash("sha256").update(canonicalJson({
    cart: input.cart, quoteId: input.quoteId, email: input.email, address: input.address,
  })).digest("hex");
}
