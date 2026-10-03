import type { NextRequest } from "next/server";
import { parseCart, parseDestination, validateShippingQuote } from "@/lib/server/shipping";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { validCartDesigns } from "@/lib/server/cart-design-validation";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  const cart = parseCart(body?.cart);
  const destination = parseDestination(body?.destination);
  if (!cart || !destination || typeof body?.quoteId !== "string" || !/^shipq_[a-f0-9-]{36}$/.test(body.quoteId))
    return error("Enter a valid shipping selection.");
  if (!validCartDesigns(cart, customizationOwners(request))) return error("Your Full Custom design changed or is unavailable. Reopen the editor and save it again.", 409);
  const quote = validateShippingQuote(body.quoteId, cart, destination);
  return quote ? json(quote) : error("Shipping options changed. Please review the current prices.", 409);
}
