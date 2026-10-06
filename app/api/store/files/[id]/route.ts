import { getDb } from "@/lib/server/db";
import { validImageId } from "@/lib/server/catalog-image";
import { downloadDisposition } from "@/lib/server/content-files";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!validImageId(id)) return new Response(null, { status: 404 });
  const row = getDb().prepare("SELECT mime_type, file_name, kind, bytes FROM content_files WHERE id = ?").get(id) as { mime_type: string; file_name: string; kind: string; bytes: Uint8Array } | undefined;
  if (!row) return new Response(null, { status: 404 });
  const bytes = new Uint8Array(row.bytes);
  const download = row.kind !== "video" || new URL(request.url).searchParams.get("download") === "1";
  const headers = new Headers({ "Content-Type": row.mime_type, "Content-Length": String(bytes.length), "X-Content-Type-Options": "nosniff", "Cache-Control": download ? "no-store" : "public, max-age=31536000, immutable", "Accept-Ranges": "bytes" });
  if (download) headers.set("Content-Disposition", downloadDisposition(row.file_name));
  const range = request.headers.get("range");
  if (!range) return new Response(bytes, { headers });
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  let start = 0; let end = bytes.length - 1;
  if (match?.[1]) { start = Number(match[1]); if (match[2]) end = Math.min(Number(match[2]), end); }
  else if (match?.[2]) start = Math.max(0, bytes.length - Number(match[2]));
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= bytes.length) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${bytes.length}` } });
  headers.set("Content-Range", `bytes ${start}-${end}/${bytes.length}`); headers.set("Content-Length", String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}
