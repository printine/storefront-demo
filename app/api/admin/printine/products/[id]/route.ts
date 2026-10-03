import { error } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET() { return error("This endpoint moved to /api/admin/products/{id}.", 410); }
export function PATCH() { return error("This endpoint moved to /api/admin/products/{id}.", 410); }
