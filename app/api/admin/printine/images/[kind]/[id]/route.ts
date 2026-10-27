import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { printineRequest } from "@/lib/server/printine";

export const runtime = "nodejs";

async function handleGET(request: NextRequest, context: { params: Promise<{ kind: string; id: string }> }) {
  if (!adminFromRequest(request)) return new Response(null, { status: 401 });
  const { kind, id } = await context.params;
  if ((kind !== "model" && kind !== "design_product") || !/^[a-zA-Z0-9._~:-]{1,160}$/.test(id)) return new Response(null, { status: 400 });
  const path = kind === "model" ? `/v1/models/${encodeURIComponent(id)}/cover` : `/v1/design-products/${encodeURIComponent(id)}/preview`;
  try {
    const upstream = await printineRequest(path);
    const contentType = upstream.headers.get("content-type") || "image/webp";
    if (!/^image\/(webp|png|jpeg)$/.test(contentType)) return new Response(null, { status: 502 });
    return new Response(upstream.body, { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch { return new Response(null, { status: 404 }); }
}

export const GET = adminRoute(handleGET);
