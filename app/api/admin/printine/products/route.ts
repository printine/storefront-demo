import { adminRoute } from "@/lib/server/admin-route";
import { error } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET() { return error("This endpoint moved to /api/admin/products.", 410); }
function handlePOST() { return error("This endpoint moved to /api/admin/products.", 410); }

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
