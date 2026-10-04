import type { NextRequest } from "next/server";
import { customerFromRequest } from "@/lib/server/auth";
import { customerCart, CustomerCartError, mutateCustomerCart } from "@/lib/server/customer-cart";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET(request: NextRequest) {
  const customer = customerFromRequest(request);
  return customer ? json({ cart: customerCart(customer.id) }) : error("Sign in required.", 401);
}

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  if (!body || typeof body.action !== "string" || typeof body.mutationId !== "string") return error("Invalid bag request.");
  try {
    return json({ cart: mutateCustomerCart(customer.id, body as Parameters<typeof mutateCustomerCart>[1], customizationOwners(request)) });
  } catch (cause) {
    return error(cause instanceof CustomerCartError ? cause.message : "Could not update your bag.",
      cause instanceof CustomerCartError ? cause.status : 500);
  }
}
