import type { NextRequest } from "next/server";
import { customerFromRequest } from "@/lib/server/auth";
import { claimDemoOrderForCustomer, listDemoOrdersForCustomer } from "@/lib/server/demo-orders";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET(request: NextRequest) {
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in to view your orders.", 401);
  return json({ orders: listDemoOrdersForCustomer(customer.id) });
}

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in to save this order.", 401);
  const body = await bodyObject(request);
  const order = claimDemoOrderForCustomer(
    typeof body?.orderNo === "string" ? body.orderNo.trim().toUpperCase() : "",
    typeof body?.accessToken === "string" ? body.accessToken.trim() : "",
    customer.id,
    customer.email,
  );
  return order ? json({ order }) : error("Order not found. Check the order number and access token.", 404);
}
