import { after, type NextRequest } from "next/server";
import { runCheckoutFulfillmentJobs } from "@/lib/server/checkout-fulfillment-jobs";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { retrieveCheckoutSession, settleCheckoutSession, StripeError } from "@/lib/server/stripe";

export const runtime = "nodejs";

/** The return page asks the server to read the session from Stripe, so payment confirms even before the webhook arrives. */
export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (typeof body?.sessionId !== "string") return error("Invalid checkout session.");
  try {
    const session = await retrieveCheckoutSession(body.sessionId);
    const result = await settleCheckoutSession(session);
    if (!result) return error("Order not found.", 404);
    if (result.newlyPaid) after(() => runCheckoutFulfillmentJobs(result.orderId));
    return json({ orderNo: result.orderNo, paymentStatus: result.paymentStatus });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Could not confirm payment.", cause instanceof StripeError && cause.status < 500 ? cause.status : 502);
  }
}
