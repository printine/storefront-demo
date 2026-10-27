import type { NextRequest } from "next/server";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { OrderPreviewError, orderPreviewStatus, saveOrderPreview, type OrderPreviewMode } from "@/lib/server/order-previews";
import { ORDER_PREVIEW_TARGET_BYTES } from "@/lib/order-preview-limits";
import { error, json, validMutation } from "@/lib/server/http";
export const runtime = "nodejs";
type Context = { params: Promise<{ mode: string; id: string }> };
const failure = (cause: unknown) => error(cause instanceof OrderPreviewError ? cause.message : "Could not prepare the order preview.", cause instanceof OrderPreviewError ? cause.status : 500);
async function identity(request: NextRequest, context: Context) {
  const { mode, id } = await context.params, value = request.nextUrl.searchParams.get("revision") ?? "";
  if (!["full_custom", "easy_customize"].includes(mode) || !/^\d{1,10}$/.test(value) || id.length > 128) throw new OrderPreviewError("Design preview not found.", 404);
  return { mode: mode as OrderPreviewMode, id, revision: Number(value), owners: customizationOwners(request) };
}
export async function GET(request: NextRequest, context: Context) {
  try { const p = await identity(request, context), response = json(orderPreviewStatus(p.mode, p.id, p.revision, p.owners)); response.headers.set("Cache-Control", "private, no-store"); response.headers.set("Vary", "Cookie"); return response; }
  catch (cause) { return failure(cause); }
}
export async function POST(request: NextRequest, context: Context) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  try {
    const p = await identity(request, context);
    if (!p.owners.length) return error("Design session expired. Reload your bag.", 401);
    const declared = request.headers.get("content-length");
    if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > ORDER_PREVIEW_TARGET_BYTES)) return error("Order preview upload is too large.", 413);
    if (!request.body) return error("Order preview is empty.", 422);
    const reader = request.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
    while (true) { const part = await reader.read(); if (part.done) break; length += part.value.byteLength;
      if (length > ORDER_PREVIEW_TARGET_BYTES) { await reader.cancel(); return error("Order preview upload is too large.", 413); } chunks.push(part.value); }
    const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return json(saveOrderPreview(p.mode, p.id, p.revision, p.owners, request.headers.get("x-printine-preview-source") ?? "", bytes, request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? ""));
  } catch (cause) { return failure(cause); }
}
