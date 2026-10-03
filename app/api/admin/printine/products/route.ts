import { error } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET() { return error("This endpoint moved to /api/admin/products.", 410); }
export function POST() { return error("This endpoint moved to /api/admin/products.", 410); }
