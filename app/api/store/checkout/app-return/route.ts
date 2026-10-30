import type { NextRequest } from "next/server";
import { appCheckoutCallback } from "@/lib/server/app-checkout-return";

export function GET(request: NextRequest) {
  const callback = appCheckoutCallback(request.nextUrl);
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" };
  if (!callback) return new Response("Invalid payment return.", { status: 400, headers });
  const escaped = callback.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  // Verified Android App Links intercept this URL before it loads. The fixed
  // scheme hands iOS back to its system session; the link remains a fallback.
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=${escaped}"><title>Return to Printine</title></head><body style="font:16px system-ui;padding:40px;text-align:center"><h1>Return to Printine</h1><p>Continue in the app to check your payment.</p><a href="${escaped}" rel="noreferrer">Open Printine</a></body></html>`, { headers });
}
