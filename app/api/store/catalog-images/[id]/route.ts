import { getDb } from "@/lib/server/db";
import { validImageId } from "@/lib/server/catalog-image";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<"/api/store/catalog-images/[id]">) {
  const { id } = await context.params;
  if (!validImageId(id)) return new Response(null, { status: 404 });
  const row = getDb().prepare("SELECT mime_type, bytes FROM catalog_images WHERE id = ?").get(id) as { mime_type: string; bytes: Uint8Array } | undefined;
  if (!row) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(row.bytes), { headers: {
    "Content-Type": row.mime_type,
    "Content-Length": String(row.bytes.byteLength),
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  } });
}
