import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { getProduct } from "@/lib/server/products";
import { emptyProductMedia, proxyAdminProductCover } from "@/lib/server/product-media";

export const runtime = "nodejs";

async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!adminFromRequest(request)) return emptyProductMedia(401);
  const product = getProduct((await context.params).id);
  if (!product) return emptyProductMedia(404);
  try { return await proxyAdminProductCover(request, product); }
  catch { return emptyProductMedia(404); }
}

export const GET = adminRoute(handleGET);
