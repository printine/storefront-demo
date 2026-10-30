import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "@/lib/customization-images";
import { imageMime } from "@/lib/server/catalog-image";
import { customizationOwner, setCustomizationCookie } from "@/lib/server/customization-drafts";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/server/db";
import { customizationOwnerActive } from "@/lib/server/customization-owner-active";
import { error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET(request: NextRequest) {
  const owner = customizationOwner(request);
  if (!owner) return error("Design session expired. Reopen the editor.", 401);
  const page = Math.max(1, Math.min(1000, Number.parseInt(request.nextUrl.searchParams.get("page") || "1", 10) || 1));
  const pageSize = Math.max(1, Math.min(50, Number.parseInt(request.nextUrl.searchParams.get("pageSize") || "24", 10) || 24));
  const db = getDb();
  const total = (db.prepare("SELECT COUNT(*) AS count FROM customization_images WHERE owner_kind=? AND owner_id=?")
    .get(owner.kind, owner.id) as { count: number }).count;
  const rows = db.prepare(`SELECT id, file_name FROM customization_images WHERE owner_kind=? AND owner_id=?
    ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(owner.kind, owner.id, pageSize, (page - 1) * pageSize) as { id: string; file_name: string }[];
  return json({ items: rows.map((row) => ({ id: row.id, name: row.file_name, url: `/api/store/customization-images/${row.id}` })), page, pageSize, total });
}

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  // Product-detail personalization uploads do not start a Full Custom draft.
  // Give a first-time guest the same private image-library ownership cookie.
  const owner = customizationOwner(request, true)!;
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) return error("Upload a JPEG, PNG, or WebP image.");
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_CUSTOMIZATION_IMAGE_BYTES + 64 * 1024) return error("Image must be 10 MB or smaller.", 413);
  if (!request.body) return error("Invalid image upload.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_CUSTOMIZATION_IMAGE_BYTES + 64 * 1024) { await reader.cancel(); return error("Image must be 10 MB or smaller.", 413); }
    chunks.push(value);
  }
  const upload = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { upload.set(chunk, offset); offset += chunk.byteLength; }
  let file: FormDataEntryValue | null;
  try {
    const parsed = new Request(request.url, { method: "POST", headers: { "Content-Type": request.headers.get("content-type")! }, body: upload });
    file = (await parsed.formData()).get("image");
  } catch { return error("Invalid image upload."); }
  if (!(file instanceof File) || file.size === 0) return error("Choose an image to upload.");
  if (file.size > MAX_CUSTOMIZATION_IMAGE_BYTES) return error("Image must be 10 MB or smaller.", 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = imageMime(bytes);
  if (!mime || file.type !== mime) return error("Use a valid JPEG, PNG, or WebP image.");
  const db = getDb();
  if (!owner || !customizationOwnerActive(owner)) return error("Sign in required.", 401);
  db.prepare("DELETE FROM customization_images WHERE owner_kind='guest' AND created_at < ?")
    .run(Math.floor(Date.now() / 1000) - 31 * 24 * 60 * 60);
  const count = (db.prepare("SELECT COUNT(*) AS count FROM customization_images WHERE owner_kind=? AND owner_id=?")
    .get(owner.kind, owner.id) as { count: number }).count;
  if (count >= 100) return error("Image library limit reached (100 files).", 409);
  const totalBytes = (db.prepare("SELECT COALESCE(SUM(length(bytes)), 0) AS total FROM customization_images WHERE owner_kind=? AND owner_id=?")
    .get(owner.kind, owner.id) as { total: number }).total;
  if (totalBytes + bytes.byteLength > 50 * 1024 * 1024) return error("Image library limit reached (50 MB).", 409);
  const id = randomUUID();
  db.prepare(`INSERT INTO customization_images (id, owner_kind, owner_id, mime_type, file_name, bytes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, owner.kind, owner.id, mime, file.name.slice(0, 255), bytes, Math.floor(Date.now() / 1000));
  const response = NextResponse.json({ id, url: `/api/store/customization-images/${id}` }, { status: 201, headers: { "Cache-Control": "no-store" } });
  setCustomizationCookie(response, owner);
  return response;
}
