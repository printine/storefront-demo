import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { getProduct } from "@/lib/server/products";
import { productSourceMedia } from "@/lib/server/product-media";
import { PrintineApiError } from "@/lib/server/printine";
export const runtime = "nodejs";
async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!adminFromRequest(request)) return Response.json({ error: "Sign in required." }, { status: 401 });
  const product = getProduct((await context.params).id);
  if (!product) return Response.json({ error: "Product not found." }, { status: 404 });
  try { return Response.json({ media: await productSourceMedia(product, true) }, { headers: { "Cache-Control": "private, no-store" } }); }
  catch (cause) { return Response.json({ error: cause instanceof PrintineApiError ? cause.message : "Could not load Printine media." }, { status: cause instanceof PrintineApiError ? cause.status : 502, headers: { "Cache-Control": "private, no-store" } }); }
}

export const GET = adminRoute(handleGET);
