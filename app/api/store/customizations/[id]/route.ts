import type { NextRequest } from "next/server";
import { customizationOwner, CustomizationDraftError, saveDraft } from "@/lib/server/customization-drafts";
import { error, json, validMutation } from "@/lib/server/http";
import { DesignRequestError, readDesignRequest } from "@/lib/server/design-request";

export const runtime = "nodejs";

export async function PUT(request: NextRequest, context: RouteContext<"/api/store/customizations/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const owner = customizationOwner(request);
  if (!owner) return error("Design session expired. Reopen the editor.", 401);
  const { id } = await context.params;
  try {
    const body = await readDesignRequest(request);
    const draft = await saveDraft(owner, id, Number(body.baseRevision), String(body.variantId || ""),
      body.designData, body.backgroundCustomized, body.isPartiallyCustomized, process.env.STORE_PUBLIC_ORIGIN || request.nextUrl.origin);
    // The editor already owns its complete design; do not echo a large document on save.
    return json(request.nextUrl.searchParams.get("response") === "summary" ? { id: draft.id, revision: draft.revision } : draft);
  } catch (cause) {
    return error(cause instanceof CustomizationDraftError || cause instanceof DesignRequestError ? cause.message : "Could not save design draft.",
      cause instanceof CustomizationDraftError || cause instanceof DesignRequestError ? cause.status : 500);
  }
}
