import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { getDemoOrderForAdmin } from "@/lib/server/demo-orders";
import { orderPreviewResponse } from "@/lib/server/order-preview-response";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; index: string }> }) {
  if (!adminFromRequest(request)) return new Response(null, { status: 404 });
  const { id, index } = await params;
  if (!/^(0|[1-9]\d?)$/.test(index)) return new Response(null, { status: 404 });
  const order = getDemoOrderForAdmin(id);
  return order ? orderPreviewResponse(order.id, Number(index)) : new Response(null, { status: 404 });
}
