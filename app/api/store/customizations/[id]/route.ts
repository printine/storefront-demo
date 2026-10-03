import type { NextRequest } from "next/server";
import { customizationOwner, CustomizationDraftError, saveDraft } from "@/lib/server/customization-drafts";
import { error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

async function boundedObject(request: NextRequest): Promise<Record<string, unknown> | null> {
  if (!request.headers.get("content-type")?.startsWith("application/json") || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 512 * 1024) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export async function PUT(request: NextRequest, context: RouteContext<"/api/store/customizations/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const owner = customizationOwner(request);
  if (!owner) return error("Design session expired. Reopen the editor.", 401);
  const body = await boundedObject(request);
  if (!body) return error("Invalid or oversized design draft.", 413);
  const { id } = await context.params;
  try {
    return json(await saveDraft(owner, id, Number(body.baseRevision), String(body.variantId || ""),
      body.designData, body.backgroundCustomized, body.isPartiallyCustomized));
  } catch (cause) {
    return error(cause instanceof CustomizationDraftError ? cause.message : "Could not save design draft.", cause instanceof CustomizationDraftError ? cause.status : 500);
  }
}
