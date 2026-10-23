import { adminRoute } from "@/lib/server/admin-route";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { imageMime, imageUrl, MAX_CATALOG_IMAGE_BYTES, pruneAbandonedImages } from "@/lib/server/catalog-image";
import { getDb } from "@/lib/server/db";
import { error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const query = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  const page = Math.max(1, Math.min(1000, Number.parseInt(request.nextUrl.searchParams.get("page") ?? "1", 10) || 1));
  const sort = request.nextUrl.searchParams.get("sort") === "oldest" ? "ASC" : "DESC";
  const limit = 48;
  const pattern = `%${query}%`;
  const db = getDb();
  const where = query ? "WHERE id LIKE ? OR file_name LIKE ?" : "";
  const params = query ? [pattern, pattern] : [];
  const total = (db.prepare(`SELECT COUNT(*) AS count FROM catalog_images ${where}`).get(...params) as { count: number }).count;
  const rows = db.prepare(`SELECT id, file_name, alt_text, mime_type, created_at FROM catalog_images ${where} ORDER BY created_at ${sort}, id ${sort} LIMIT ? OFFSET ?`)
    .all(...params, limit, (page - 1) * limit) as { id: string; file_name: string | null; alt_text: string; mime_type: string; created_at: number }[];
  return json({ images: rows.map((row) => ({ id: row.id, name: row.file_name || `Image ${row.id.slice(0, 8)}`, altText: row.alt_text, mimeType: row.mime_type, createdAt: row.created_at, url: imageUrl(row.id) })), total, page, pageSize: limit });
}

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) return error("Upload a JPEG, PNG, or WebP image.");
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_CATALOG_IMAGE_BYTES + 64 * 1024) return error("Image must be 3 MB or smaller.", 413);
  let file: FormDataEntryValue | null;
  try { file = (await request.formData()).get("image"); }
  catch { return error("Invalid image upload."); }
  if (!(file instanceof File) || file.size === 0) return error("Choose an image to upload.");
  if (file.size > MAX_CATALOG_IMAGE_BYTES) return error("Image must be 3 MB or smaller.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = imageMime(bytes);
  if (!mime || file.type !== mime) return error("Use a valid JPEG, PNG, or WebP image.");
  const db = getDb();
  pruneAbandonedImages(db);
  const imageId = randomUUID();
  db.prepare("INSERT INTO catalog_images (id, mime_type, file_name, bytes, created_at, retained) VALUES (?, ?, ?, ?, ?, 1)")
    .run(imageId, mime, file.name.slice(0, 255), bytes, Math.floor(Date.now() / 1000));
  return json({ imageId, imageUrl: imageUrl(imageId) }, 201);
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
