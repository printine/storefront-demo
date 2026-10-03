import type { NextRequest } from "next/server";
import { createShippingQuotes, parseCart, parseDestination } from "@/lib/server/shipping";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { validCartDesigns } from "@/lib/server/cart-design-validation";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  const cart = parseCart(body?.cart);
  const destination = parseDestination(body?.destination);
  if (!cart || !destination) return error("Enter a valid cart and delivery country.");
  if (!validCartDesigns(cart, customizationOwners(request))) return error("Your Full Custom design changed or is unavailable. Reopen the editor and save it again.", 409);
  return json(createShippingQuotes(cart, destination));
}
