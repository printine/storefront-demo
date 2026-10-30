import { after, type NextRequest } from "next/server";
import { runStoreBackgroundJobs } from "@/lib/server/store-background-jobs";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { retrieveCheckoutSession, settleCheckoutSession, StripeError } from "@/lib/server/stripe";
import { customerFromRequest } from "@/lib/server/auth";
import { getDemoOrderForCustomer, getDemoOrderForGuest } from "@/lib/server/demo-orders";

export const runtime = "nodejs";

/** The return page asks the server to read the session from Stripe, so payment confirms even before the webhook arrives. */
export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (typeof body?.sessionId !== "string") return error("Invalid checkout session.");
  const expectsOrder = "orderNo" in body;
  const customer = expectsOrder ? customerFromRequest(request) : null;
  const ownedOrder = expectsOrder && typeof body.orderNo === "string"
    ? (typeof body.accessToken === "string" ? getDemoOrderForGuest(body.orderNo, body.accessToken) : null) ??
      (customer ? getDemoOrderForCustomer(body.orderNo, customer.id) : null) : null;
  if (expectsOrder && !ownedOrder) return error("Order not found.", 404);
  try {
    const session = await retrieveCheckoutSession(body.sessionId);
    if (ownedOrder && (session.metadata?.order_id ?? session.client_reference_id) !== ownedOrder.id) return error("Order not found.", 404);
    const result = await settleCheckoutSession(session);
    if (!result) return error("Order not found.", 404);
    if (result.newlyPaid) after(() => runStoreBackgroundJobs(result.orderId));
    return json({ orderNo: result.orderNo, paymentStatus: result.paymentStatus });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Could not confirm payment.", cause instanceof StripeError && cause.status < 500 ? cause.status : 502);
  }
}
