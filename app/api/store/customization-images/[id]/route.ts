import type { NextRequest } from "next/server";
import { validImageId } from "@/lib/server/catalog-image";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { getDb } from "@/lib/server/db";

export const runtime = "nodejs";

export async function GET(request: NextRequest, context: RouteContext<"/api/store/customization-images/[id]">) {
  const { id } = await context.params;
  if (!validImageId(id)) return new Response(null, { status: 404 });
  const db = getDb();
  const row = customizationOwners(request).map((owner) => db.prepare(`SELECT mime_type, bytes FROM customization_images
    WHERE id=? AND owner_kind=? AND owner_id=?`).get(id, owner.kind, owner.id) as { mime_type: string; bytes: Uint8Array } | undefined)
    .find((item) => item !== undefined);
  if (!row) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(row.bytes), { headers: {
    "Content-Type": row.mime_type,
    "Content-Length": String(row.bytes.byteLength),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
