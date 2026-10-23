import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { fulfillmentReceipt, submitFulfillment, syncFulfillment } from "@/lib/server/printine-fulfillment";
import { PrintineApiError } from "@/lib/server/printine";
export const runtime = "nodejs";
type Context = {
    params: Promise<{
        id: string;
    }>;
};
async function handleGET(request: NextRequest, context: Context) { if (!adminFromRequest(request))
    return error("Sign in required.", 401); return json({ fulfillment: fulfillmentReceipt((await context.params).id, request.nextUrl.searchParams.get("fulfillmentOrderId") ?? undefined) }); }
async function handlePOST(request: NextRequest, context: Context) { if (!validMutation(request))
    return error("Invalid request.", 403); if (!adminFromRequest(request))
    return error("Sign in required.", 401); const body = await bodyObject(request), id = (await context.params).id; try {
    if (body?.fulfillmentOrderId !== undefined && (typeof body.fulfillmentOrderId !== "string" || !/^fo_[a-f0-9-]{36}$/.test(body.fulfillmentOrderId)))
        return error("Choose a valid fulfillment order.");
    const fulfillmentOrderId = body?.fulfillmentOrderId as string | undefined;
    if (body?.action === "submit")
        return json({ fulfillment: await submitFulfillment(id, fulfillmentOrderId) });
    if (body?.action === "sync")
        return json({ fulfillment: await syncFulfillment(id, fulfillmentOrderId) });
    return error("Choose submit or sync.");
}
catch (cause) {
    return error(cause instanceof Error ? cause.message : "Request failed.", cause instanceof PrintineApiError ? cause.status : 502);
} }

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
