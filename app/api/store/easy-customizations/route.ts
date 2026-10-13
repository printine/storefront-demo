import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { customizationOwner, customizationOwners, setCustomizationCookie } from "@/lib/server/customization-drafts";
import { DesignRequestError, readDesignRequest } from "@/lib/server/design-request";
import { EasyCartError, saveEasyCartSnapshot } from "@/lib/server/easy-cart-snapshots";
import { PrintineApiError } from "@/lib/server/printine";
import { error, validMutation } from "@/lib/server/http";
export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  try {
    const body = await readDesignRequest(request);
    const owner = customizationOwner(request, true)!;
    const started = performance.now();
    const result = await saveEasyCartSnapshot(owner, [...customizationOwners(request), owner], body, request.nextUrl.origin);
    const response = NextResponse.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
    response.headers.set("Server-Timing", `save_design;dur=${(performance.now() - started).toFixed(1)}`);
    setCustomizationCookie(response, owner); return response;
  } catch (cause) {
    return error(cause instanceof EasyCartError || cause instanceof DesignRequestError || cause instanceof PrintineApiError ? cause.message : "Could not save the semi-custom design.",
      cause instanceof EasyCartError || cause instanceof DesignRequestError || cause instanceof PrintineApiError ? cause.status : 500);
  }
}
