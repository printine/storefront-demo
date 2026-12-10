import { prepareEasyOrderArchives, prepareReadyOrderDesigns } from "@/lib/server/designed-order-preparations";
import { after, type NextRequest } from "next/server";
import { createDemoOrder } from "@/lib/server/demo-orders";
import { resumeCheckoutFulfillment } from "@/lib/server/checkout-fulfillment-jobs";
import { runStoreBackgroundJobs } from "@/lib/server/store-background-jobs";
import { PrintineApiError } from "@/lib/server/printine";
import { customerFromRequest } from "@/lib/server/auth";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { getDb } from "@/lib/server/db";
import { prepareEasyOrderDesignsLocal } from "@/lib/server/easy-order-designs";
import { createCheckoutSession, StripeError, stripeCheckoutEnabled } from "@/lib/server/stripe";

import { OrderPreviewError } from "@/lib/server/order-previews";
import { parseAppCheckoutReturn, validAppReturnState } from "@/lib/server/app-checkout-return";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (request.headers.has("authorization") && !customer) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  if (!body) return error("Invalid checkout request.");
  const appReturn = parseAppCheckoutReturn(body.paymentReturn);
  if ("paymentReturn" in body && !appReturn) return error("Invalid app payment return.");
  const started = performance.now();
  try {
    const owners = customizationOwners(request);
    // Accepted retries must use the original frozen order, even after the source work is retired.
    const existing = typeof body.idempotencyKey === "string" && getDb().prepare("SELECT id FROM demo_orders WHERE idempotency_key=?").get(body.idempotencyKey);
    const easyDesigns = existing ? undefined : prepareEasyOrderDesignsLocal(body.cart, owners);
    const readyDesigns = existing ? undefined : await prepareReadyOrderDesigns(body);
    const easyArchives = await prepareEasyOrderArchives(body, easyDesigns, owners);
    const preparedAt = performance.now();
    const saved = createDemoOrder(body as Parameters<typeof createDemoOrder>[0], customerFromRequest(request)?.id ?? null, owners, easyDesigns,
      { readyDesigns, easyArchives, ...(stripeCheckoutEnabled() ? { awaitPayment: "stripe" as const } : {}) });
    const savedAt = performance.now();
    let checkoutUrl: string | undefined;
    let checkoutSessionId: string | undefined, checkoutReturnState: string | undefined;
    if (saved.order.paymentStatus === "expired") return json({ error: "The payment session for this order ended. Review your bag and place the order again.", restart: true }, 409);
    if (saved.order.paymentStatus === "pending") {
      const session = await createCheckoutSession(saved.order.id, request.nextUrl.origin, appReturn ?? undefined);
      if (!session.url) throw new StripeError("Stripe did not return a checkout page.", 502);
      checkoutUrl = session.url;
      checkoutSessionId = session.id;
      if (session.metadata?.app_return_version === "1" && validAppReturnState(session.metadata.app_return_state)) checkoutReturnState = session.metadata.app_return_state;
    } else {
      if (existing && resumeCheckoutFulfillment(saved.order.id).changes) saved.order.fulfillmentPending = true;
      after(() => runStoreBackgroundJobs(saved.order.id));
    }
    const response = json({ ...saved, ...(checkoutUrl ? { checkoutUrl, checkoutSessionId, ...(checkoutReturnState ? { checkoutReturnState } : {}) } : {}) }, 201);
    const finished = performance.now();
    response.headers.set("Server-Timing", `prepare_designs;dur=${(preparedAt - started).toFixed(1)},save_order;dur=${(savedAt - preparedAt).toFixed(1)},total;dur=${(finished - started).toFixed(1)}`);
    console.info(JSON.stringify({ event: "checkout_saved", prepare_ms: Math.round(preparedAt - started), save_ms: Math.round(savedAt - preparedAt), total_ms: Math.round(finished - started) }));
    return response;
  }
  catch (cause) {
    if (cause instanceof OrderPreviewError) return json({ error: cause.message, ...(cause.code ? { code: cause.code } : {}) }, cause.status);
    return error(cause instanceof Error ? cause.message : "Could not create order.", cause instanceof PrintineApiError ? cause.status :
      cause instanceof StripeError ? [409, 503].includes(cause.status) ? cause.status : 502 : 409);
  }
}
