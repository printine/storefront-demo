import { availableCountries } from "@/lib/server/shipping";
import { json } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET() {
  return json({ countries: availableCountries() });
}
