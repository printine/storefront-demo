import type { NextRequest } from "next/server";
import { customerFromRequest } from "@/lib/server/auth";
import { getDemoOrderForCustomer, getDemoOrderForGuest } from "@/lib/server/demo-orders";
import { orderPreviewResponse } from "@/lib/server/order-preview-response";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ orderNo: string; index: string }> }) {
  const { orderNo, index } = await params;
  if (!/^(0|[1-9]\d?)$/.test(index)) return new Response(null, { status: 404 });
  const token = request.nextUrl.searchParams.get("access_token");
  const customer = customerFromRequest(request);
  if (request.headers.has("authorization") && !customer) return Response.json({ error: "Sign in required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const order = (token ? getDemoOrderForGuest(orderNo, token) : null) ?? (customer ? getDemoOrderForCustomer(orderNo, customer.id) : null);
  return order ? orderPreviewResponse(order.id, Number(index)) : new Response(null, { status: 404 });
}
