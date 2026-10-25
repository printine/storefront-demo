import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { fulfillmentAccount, saveWebhookSecret } from "@/lib/server/printine-fulfillment";
import { CredentialStorageError } from "@/lib/server/credential-bindings";
import { PrintineApiError } from "@/lib/server/printine";
export const runtime = "nodejs";
function failure(cause: unknown) { return error(cause instanceof PrintineApiError || cause instanceof CredentialStorageError ? cause.message : "Fulfillment request failed.", cause instanceof PrintineApiError || cause instanceof CredentialStorageError ? cause.status : 502); }
async function handleGET(request: NextRequest) { const actor = adminFromRequest(request); if (!actor)
    return error("Sign in required.", 401); if (actor.role === "staff")
    return error("Owner or admin access required.", 403); try {
    const value = request.nextUrl.searchParams.get("page") ?? "1";
    if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 10000) return error("Invalid transaction page.", 400);
    const balanceOnly = request.nextUrl.searchParams.get("balanceOnly");
    if (balanceOnly !== null && balanceOnly !== "1") return error("Invalid balance-only option.", 400);
    return json(await fulfillmentAccount(Number(value), { balanceOnly: balanceOnly === "1" }));
}
catch (cause) {
    return failure(cause);
} }
async function handlePOST(request: NextRequest) { if (!validMutation(request))
    return error("Invalid request.", 403); const actor = adminFromRequest(request); if (!actor)
    return error("Sign in required.", 401); if (actor.role === "staff")
    return error("Owner or admin access required.", 403); const body = await bodyObject(request); if (typeof body?.signingSecret !== "string")
    return error("Signing secret required."); try {
    return json(await saveWebhookSecret(body.signingSecret));
}
catch (cause) {
    return failure(cause);
} }

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
