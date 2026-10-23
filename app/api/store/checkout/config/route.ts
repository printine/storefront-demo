import { json } from "@/lib/server/http";
import { stripeCheckoutEnabled } from "@/lib/server/stripe";

export const runtime = "nodejs";

export function GET() {
  return json({ stripe: stripeCheckoutEnabled() });
}
