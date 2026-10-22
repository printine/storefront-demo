import type { NextRequest } from "next/server";
import { customerFromRequest } from "@/lib/server/auth";
import { getDemoOrderForCustomer, getDemoOrderForGuest } from "@/lib/server/demo-orders";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { cancelCheckoutSession, StripeError } from "@/lib/server/stripe";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (typeof body?.orderNo !== "string") return error("Invalid order.");
  const customer = customerFromRequest(request);
  const order = (typeof body.accessToken === "string" ? getDemoOrderForGuest(body.orderNo, body.accessToken) : null) ??
    (customer ? getDemoOrderForCustomer(body.orderNo, customer.id) : null);
  if (!order) return error("Order not found.", 404);
  try { return json({ paymentStatus: await cancelCheckoutSession(order.id) }); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not cancel payment.", cause instanceof StripeError && cause.status < 500 ? cause.status : 502); }
}
