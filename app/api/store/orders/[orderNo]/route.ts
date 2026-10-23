import type { NextRequest } from "next/server";
import { customerFromRequest } from "@/lib/server/auth";
import { getDemoOrderForCustomer, getDemoOrderForGuest } from "@/lib/server/demo-orders";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ orderNo: string }> }) {
  const orderNo = (await params).orderNo;
  const token = request.nextUrl.searchParams.get("access_token");
  const customer = customerFromRequest(request);
  if (request.headers.has("authorization") && !customer) return Response.json({ error: "Sign in required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const order = (token ? getDemoOrderForGuest(orderNo, token) : null) ?? (customer ? getDemoOrderForCustomer(orderNo, customer.id) : null);
  return order ? json({ order }) : error("Order not found.", 404);
}
