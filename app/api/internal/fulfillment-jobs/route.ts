import { databaseContext } from "@/lib/server/database-context";
import { runCheckoutFulfillmentJobs } from "@/lib/server/checkout-fulfillment-jobs";

export const runtime = "nodejs";

export async function POST() {
  // This flag is provided by the Durable Object alarm's in-process call. No HTTP header can grant it.
  if (!databaseContext.getStore()?.internalFulfillmentAlarm) return new Response(null, { status: 404 });
  await runCheckoutFulfillmentJobs();
  return new Response(null, { status: 204 });
}
