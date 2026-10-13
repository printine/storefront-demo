"use client";

export type CheckoutShippingLine = {
  productId: string; variantId: string; quantity: number;
  personalizationMode?: "full_custom" | "easy_customize"; designSessionId?: string; designReference?: string;
};
export type CheckoutDestination = { countryCode: string; state: string; postal: string };
export type CheckoutShippingOption = { quoteId: string; id: string; name: string; priceCents: number; currency: "USD"; minDays: number; maxDays: number };
export type CheckoutShippingQuote = { options: CheckoutShippingOption[]; subtotalCents: number; currency: "USD" };
export type ValidatedShippingQuote = { optionId: string; name: string; subtotalCents: number; shippingCents: number; totalCents: number; currency: "USD"; minDays: number; maxDays: number };

async function shippingRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/store/shipping/${path}`, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json", "x-printine-request": "1" },
  });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error || `Shipping request failed (${response.status}).`);
  return result;
}

export function listShippingDestinations() {
  return shippingRequest<{ countries: { code: string; name: string }[] }>("destinations");
}

export function getShippingQuotes(cart: CheckoutShippingLine[], destination: CheckoutDestination, signal?: AbortSignal) {
  return shippingRequest<CheckoutShippingQuote>("quotes", { cart, destination }, signal);
}

export function validateShippingSelection(quoteId: string, cart: CheckoutShippingLine[], destination: CheckoutDestination) {
  return shippingRequest<ValidatedShippingQuote>("validate", { quoteId, cart, destination });
}
