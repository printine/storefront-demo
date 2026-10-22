import type { NextRequest } from "next/server";
import { customizationOwners } from "@/lib/server/customization-drafts";
import {
  CustomizationPreviewError, MAX_CUSTOMIZATION_PREVIEW_BYTES, MAX_CUSTOMIZATION_PREVIEW_BATCH_BYTES, previewForDraftRevision, previewForDraftView, saveCustomizationPreview, saveCustomizationPreviewView, saveCustomizationPreviewViews,
} from "@/lib/server/customization-previews";
import { error, json, validMutation } from "@/lib/server/http";
import { CUSTOMIZATION_PREVIEW_RENDERER_VERSION } from "@/lib/customization-preview-version";

export const runtime = "nodejs";

function requestedRevision(request: NextRequest): number {
  const value = request.nextUrl.searchParams.get("revision") || "";
  return /^\d{1,10}$/.test(value) ? Number(value) : NaN;
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const revision = requestedRevision(request);
  const viewId = request.nextUrl.searchParams.get("viewId");
  if (!Number.isSafeInteger(revision)) return new Response(null, { status: 404 });
  if (viewId !== null && (!viewId || viewId.length > 200 || request.nextUrl.searchParams.get("rendererVersion") !== CUSTOMIZATION_PREVIEW_RENDERER_VERSION))
    return new Response(null, { status: 404 });
  const preview = customizationOwners(request).map((owner) => viewId ? previewForDraftView(owner, id, revision, viewId) : previewForDraftRevision(owner, id, revision)).find(Boolean);
  if (!preview) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(preview.bytes), { headers: {
    "Content-Type": preview.mimeType,
    "Content-Length": String(preview.bytes.byteLength),
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const owners = customizationOwners(request);
  if (!owners.length) return error("Design session expired. Reopen the editor.", 401);
  const revision = requestedRevision(request);
  const viewId = request.nextUrl.searchParams.get("viewId");
  if (viewId !== null && (!viewId || viewId.length > 200)) return error("Invalid design view.");
  if (!Number.isSafeInteger(revision) || revision < 2) return error("Invalid design revision.");
  const mime = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || "";
  const batch = mime === "multipart/form-data";
  if ((viewId !== null || batch) && request.nextUrl.searchParams.get("rendererVersion") !== CUSTOMIZATION_PREVIEW_RENDERER_VERSION)
    return error("The preview renderer changed. Reload the product before generating another view.", 409);
  if (!batch && mime !== "image/png" && mime !== "image/webp") return error("Upload a PNG or WebP design preview.");
  const maxBytes = batch ? MAX_CUSTOMIZATION_PREVIEW_BATCH_BYTES + 64 * 1024 : MAX_CUSTOMIZATION_PREVIEW_BYTES;
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return error("Design preview upload is too large.", 413);
  if (!request.body) return error("Design preview is empty.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBytes) { await reader.cancel(); return error("Design preview upload is too large.", 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const images: { viewId: string; bytes: Uint8Array; mimeType: string }[] = [];
  if (batch) {
    try {
      const form = await new Request(request.url, { method: "POST", headers: { "Content-Type": request.headers.get("content-type")! }, body: bytes }).formData();
      if (Array.from(form.keys()).length > 30) return error("Too many design preview views.");
      for (const [viewId, file] of form.entries()) {
        if (!viewId || viewId.length > 200 || !(file instanceof File)) return error("Invalid design preview view.");
        images.push({ viewId, bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type });
      }
    } catch { return error("Invalid design preview collection."); }
  }
  const { id } = await context.params;
  for (const owner of owners) {
    try { return json(batch ? await saveCustomizationPreviewViews(owner, id, revision, images) : viewId ? await saveCustomizationPreviewView(owner, id, revision, viewId, bytes, mime) : saveCustomizationPreview(owner, id, revision, bytes, mime), 201); }
    catch (cause) {
      if (cause instanceof CustomizationPreviewError && cause.status === 404) continue;
      return error(cause instanceof CustomizationPreviewError ? cause.message : "Could not save the design preview.",
        cause instanceof CustomizationPreviewError ? cause.status : 500);
    }
  }
  return error("Design draft not found.", 404);
}
