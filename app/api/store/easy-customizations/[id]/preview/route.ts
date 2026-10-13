import type { NextRequest } from "next/server";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { EasyCartError, readEasyCartPreview, saveEasyCartPreview } from "@/lib/server/easy-cart-snapshots";
import { MAX_CUSTOMIZATION_PREVIEW_BYTES } from "@/lib/server/customization-previews";
import { PrintineApiError } from "@/lib/server/printine";
import { error, json, validMutation } from "@/lib/server/http";
export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const preview = readEasyCartPreview(id, customizationOwners(request));
  if (!preview) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(preview.bytes), { headers: { "Content-Type": preview.mime_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
export async function POST(request: NextRequest, { params }: Params) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const owners = customizationOwners(request);
  if (!owners.length) return error("Design session expired. Reload the product.", 401);
  if (!request.body) return error("Design preview is empty.");
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > MAX_CUSTOMIZATION_PREVIEW_BYTES) { await reader.cancel(); return error("Design preview exceeds 5 MB.", 413); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const { id } = await params;
    return json(await saveEasyCartPreview(id, owners, bytes, request.headers.get("content-type")?.split(";")[0] || ""), 201);
  } catch (cause) {
    return error(cause instanceof EasyCartError || cause instanceof PrintineApiError ? cause.message : "Could not save the preview.",
      cause instanceof EasyCartError || cause instanceof PrintineApiError ? cause.status : 500);
  }
}
