import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { getProduct } from "@/lib/server/products";
import { emptyProductMedia, proxyProductMedia } from "@/lib/server/product-media";
export const runtime = "nodejs";
async function handleGET(request: NextRequest, context: { params: Promise<{ id: string; mediaId: string }> }) {
  if (!adminFromRequest(request)) return emptyProductMedia(401);
  const { id, mediaId } = await context.params;
  const product = getProduct(id);
  if (!product) return emptyProductMedia(404);
  try { return await proxyProductMedia(request, product, mediaId, true); } catch { return emptyProductMedia(404); }
}

export const GET = adminRoute(handleGET);
