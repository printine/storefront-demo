import { after, type NextRequest } from "next/server";
import { runStoreBackgroundJobs } from "@/lib/server/store-background-jobs";
import { error, json } from "@/lib/server/http";
import { queueStripeFinancialEvent, settleCheckoutSession, StripeError, verifyStripeWebhook } from "@/lib/server/stripe";

export const runtime = "nodejs";

const SESSION_EVENTS = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"]);

export async function POST(request: NextRequest) {
  const payload = await request.text();
  let event: Awaited<ReturnType<typeof verifyStripeWebhook>>;
  try { event = await verifyStripeWebhook(payload, request.headers.get("stripe-signature")); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Invalid webhook.", cause instanceof StripeError ? cause.status : 400); }
  if (!SESSION_EVENTS.has(event.type)) {
    try { queueStripeFinancialEvent(event); after(() => runStoreBackgroundJobs()); } catch { /* Reconciliation is optional to webhook acknowledgement. */ }
    return json({ received: true });
  }
  try {
    const result = await settleCheckoutSession(event.data.object, event.type === "checkout.session.async_payment_failed");
    if (result?.newlyPaid) after(() => runStoreBackgroundJobs(result.orderId));
    return json({ received: true });
  } catch (cause) {
    console.error(JSON.stringify({ event: "stripe_webhook_failed", stripe_event: event.id, message: cause instanceof Error ? cause.message : String(cause) }));
    // A mismatched amount cannot succeed on retry, so acknowledge it instead of letting Stripe redeliver for days.
    if (cause instanceof StripeError && cause.status === 409) return json({ received: true });
    return error("Webhook processing failed.", 500);
  }
}
