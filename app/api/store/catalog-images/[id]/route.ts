import { getDb } from "@/lib/server/db";
import { validImageId } from "@/lib/server/catalog-image";
import { downloadDisposition } from "@/lib/server/content-files";

export const runtime = "nodejs";

export async function GET(request: Request, context: RouteContext<"/api/store/catalog-images/[id]">) {
  const { id } = await context.params;
  if (!validImageId(id)) return new Response(null, { status: 404 });
  const row = getDb().prepare("SELECT mime_type, file_name, bytes FROM catalog_images WHERE id = ?").get(id) as { mime_type: string; file_name: string | null; bytes: Uint8Array } | undefined;
  if (!row) return new Response(null, { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new Response(new Uint8Array(row.bytes), { headers: {
    "Content-Type": row.mime_type,
    "Content-Length": String(row.bytes.byteLength),
    "Cache-Control": download ? "no-store" : "public, max-age=31536000, immutable",
    ...(download ? { "Content-Disposition": downloadDisposition(row.file_name || "image") } : {}),
    "X-Content-Type-Options": "nosniff",
  } });
}
