import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { getProduct } from "@/lib/server/products";
import { productSourceMedia } from "@/lib/server/product-media";
export const runtime = "nodejs";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!adminFromRequest(request)) return Response.json({ error: "Sign in required." }, { status: 401 });
  const product = getProduct((await context.params).id);
  if (!product) return Response.json({ error: "Product not found." }, { status: 404 });
  try { return Response.json({ media: await productSourceMedia(product, true) }, { headers: { "Cache-Control": "private, no-store" } }); }
  catch { return Response.json({ error: "Could not load Printine media." }, { status: 502 }); }
}
