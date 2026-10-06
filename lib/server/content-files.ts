import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { MAX_FILE_BYTES, type ContentFile, type FileKind, type FilesResult, type FileUsage } from "../files";
import { getDb } from "./db";
import { imageMime, imageUrl, MAX_CATALOG_IMAGE_BYTES, validImageId } from "./catalog-image";

export class FileError extends Error { constructor(message: string, public status = 400) { super(message); } }
type FileRow = { id: string; file_name: string; mime_type: string; kind: FileKind; size: number; alt_text: string; revision: number; created_at: number; updated_at: number };
const fileRows = `SELECT id, COALESCE(file_name, 'Image ' || substr(id, 1, 8)) AS file_name, mime_type, 'image' AS kind, length(bytes) AS size, alt_text, revision, created_at, COALESCE(updated_at, created_at) AS updated_at FROM catalog_images
  UNION ALL SELECT id, file_name, mime_type, kind, length(bytes) AS size, '' AS alt_text, revision, created_at, updated_at FROM content_files`;
const now = () => Math.floor(Date.now() / 1000);
const fileUrl = (row: { id: string; kind: FileKind }) => row.kind === "image" ? imageUrl(row.id)! : `/api/store/files/${row.id}`;
const fileTable = (row: FileRow) => row.kind === "image" ? "catalog_images" : "content_files";
function findRow(db: DatabaseSync, id: string) {
  if (!validImageId(id)) throw new FileError("File not found.", 404);
  const row = db.prepare(`SELECT * FROM (${fileRows}) WHERE id = ?`).get(id) as FileRow | undefined;
  if (!row) throw new FileError("File not found.", 404);
  return row;
}
function usages(db: DatabaseSync, rows: FileRow[]) {
  const result = new Map(rows.map((row) => [row.id, [] as FileUsage[]]));
  const urls = rows.map((row) => ({ id: row.id, url: fileUrl(row) }));
  const add = (id: string | null, usage: FileUsage) => {
    const list = id && result.get(id);
    if (list && !list.some((item) => item.kind === usage.kind && item.href === usage.href)) list.push(usage);
  };
  const scan = (text: string | null, usage: FileUsage) => {
    if (!text) return;
    let decoded = text;
    try { decoded = decodeURIComponent(text); } catch { /* HTML or JSON may contain a literal percent sign. */ }
    for (const item of urls) if (decoded.includes(item.url)) add(item.id, usage);
  };
  for (const product of db.prepare("SELECT id, title, image_id, description_html FROM store_products").all() as { id: string; title: string; image_id: string | null; description_html: string | null }[]) {
    const usage: FileUsage = { kind: "product", title: product.title, href: `/admin/products/${product.id}` };
    add(product.image_id, usage); scan(product.description_html, usage);
  }
  for (const row of db.prepare("SELECT p.id, p.title, i.image_id FROM store_product_images i JOIN store_products p ON p.id = i.product_id").all() as { id: string; title: string; image_id: string }[])
    add(row.image_id, { kind: "product", title: row.title, href: `/admin/products/${row.id}` });
  for (const [table, kind, path] of [["catalog_categories", "category", "categories"], ["catalog_collections", "collection", "collections"]] as const)
    for (const row of db.prepare(`SELECT id, name, image_id FROM ${table} WHERE image_id IS NOT NULL`).all() as { id: string; name: string; image_id: string }[])
      add(row.image_id, { kind, title: row.name, href: `/admin/${path}/${row.id}` });
  for (const row of db.prepare("SELECT id, title, items_json FROM store_menus").all() as { id: string; title: string; items_json: string }[])
    scan(row.items_json, { kind: "menu", title: row.title, href: `/admin/menus/${row.id}` });
  for (const row of db.prepare("SELECT id, title, content_html FROM store_pages").all() as { id: string; title: string; content_html: string }[])
    scan(row.content_html, { kind: "page", title: row.title, href: `/admin/pages/${row.id}` });
  for (const row of db.prepare("SELECT id, order_no, items_json FROM demo_orders").all() as { id: string; order_no: string; items_json: string }[])
    scan(row.items_json, { kind: "order", title: `Order #${row.order_no}`, href: `/admin/orders/${row.id}` });
  return result;
}
function hydrate(rows: FileRow[], db: DatabaseSync): ContentFile[] {
  const used = usages(db, rows);
  return rows.map((row) => ({ id: row.id, name: row.file_name, kind: row.kind, mimeType: row.mime_type, size: row.size, altText: row.alt_text, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at, url: fileUrl(row), usedIn: used.get(row.id) ?? [] }));
}
export function listFiles(params: URLSearchParams): FilesResult {
  const db = getDb();
  const query = (params.get("q") ?? "").trim().slice(0, 100);
  const kind = params.get("kind");
  const where: string[] = []; const bindings: string[] = [];
  if (query) { where.push("(file_name LIKE ? ESCAPE '\\' OR alt_text LIKE ? ESCAPE '\\')"); const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`; bindings.push(pattern, pattern); }
  if (kind && ["image", "video", "file"].includes(kind)) { where.push("kind = ?"); bindings.push(kind); }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (db.prepare(`SELECT COUNT(*) AS count FROM (${fileRows}) ${filter}`).get(...bindings) as { count: number }).count;
  const pageSize = 30;
  const requestedPage = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
  const sort = params.get("sort") === "name" ? "file_name COLLATE NOCASE ASC, id ASC" : params.get("sort") === "oldest" ? "created_at ASC, id ASC" : "created_at DESC, id DESC";
  const rows = db.prepare(`SELECT * FROM (${fileRows}) ${filter} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...bindings, pageSize, (page - 1) * pageSize) as FileRow[];
  return { files: hydrate(rows, db), total, page, pageSize };
}
export function getFile(id: string) { const db = getDb(); return hydrate([findRow(db, id)], db)[0]; }
function safeName(value: string) {
  return value.split(/[\\/]/).pop()!.replace(/[\x00-\x1f\x7f<>:"|?*]/g, "").trim().slice(0, 180);
}
function uploadType(bytes: Uint8Array, name: string): { mime: string; kind: FileKind } | null {
  const extension = name.split(".").pop()?.toLowerCase();
  const image = imageMime(bytes);
  if (image && ({ "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"], "image/webp": ["webp"] }[image]).includes(extension ?? "")) return { mime: image, kind: "image" };
  const start = String.fromCharCode(...bytes.slice(0, 12));
  if (extension === "pdf" && start.startsWith("%PDF-")) return { mime: "application/pdf", kind: "file" };
  if (extension === "zip" && bytes[0] === 80 && bytes[1] === 75 && ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6))) return { mime: "application/zip", kind: "file" };
  if (extension === "mp4" && start.slice(4, 8) === "ftyp") return { mime: "video/mp4", kind: "video" };
  if (extension === "webm" && [26, 69, 223, 163].every((value, index) => bytes[index] === value)) return { mime: "video/webm", kind: "video" };
  if (extension === "txt" || extension === "csv") {
    try { const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); if (!text.includes("\0")) return { mime: extension === "csv" ? "text/csv" : "text/plain", kind: "file" }; } catch { return null; }
  }
  return null;
}
export async function uploadFile(file: File) {
  if (!file.size) throw new FileError("Choose a non-empty file.");
  if (file.size > MAX_FILE_BYTES) throw new FileError("Files must be 20 MB or smaller.", 413);
  const name = safeName(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = uploadType(bytes, name);
  if (!type) throw new FileError("Use a valid JPEG, PNG, WebP, MP4, WebM, PDF, CSV, TXT, or ZIP file.");
  if (type.kind === "image" && file.size > MAX_CATALOG_IMAGE_BYTES) throw new FileError("Images must be 3 MB or smaller.", 413);
  const db = getDb(); const id = randomUUID(); const created = now();
  if (type.kind === "image") db.prepare("INSERT INTO catalog_images (id, file_name, mime_type, bytes, retained, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)").run(id, name, type.mime, bytes, created, created);
  else db.prepare("INSERT INTO content_files (id, file_name, mime_type, kind, bytes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, name, type.mime, type.kind, bytes, created, created);
  return getFile(id);
}
export function updateFile(id: string, input: Record<string, unknown>) {
  const db = getDb(); const row = findRow(db, id);
  if (typeof input.name !== "string" || !input.name.trim() || input.name.length > 180 || safeName(input.name) !== input.name.trim()) throw new FileError("Enter a file name up to 180 characters without slashes or special characters.");
  const name = input.name.trim();
  const originalExtension = row.file_name.includes(".") ? row.file_name.split(".").pop()!.toLowerCase() : null;
  if (originalExtension && name.split(".").pop()?.toLowerCase() !== originalExtension) throw new FileError("Keep the file's original extension when renaming.");
  if (typeof input.altText !== "string" || input.altText.length > 512) throw new FileError("Alt text must be 512 characters or fewer.");
  if (!Number.isSafeInteger(input.revision) || input.revision !== row.revision) throw new FileError("This file changed in another window. Refresh and try again.", 409);
  const changed = row.kind === "image" ? db.prepare("UPDATE catalog_images SET file_name = ?, alt_text = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?").run(name, input.altText.trim(), now(), id, row.revision)
    : db.prepare("UPDATE content_files SET file_name = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?").run(name, now(), id, row.revision);
  if (!changed.changes) throw new FileError("This file changed in another window. Refresh and try again.", 409);
  return getFile(id);
}
export function deleteFiles(input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 50 || input.some((item) => !item || typeof item !== "object" || !validImageId(item.id) || !Number.isSafeInteger(item.revision)) || new Set(input.map((item) => item.id)).size !== input.length) throw new FileError("Select up to 50 different files to delete.");
  const db = getDb(); db.exec("BEGIN IMMEDIATE");
  try {
    const rows = input.map((item) => { const row = findRow(db, item.id); if (row.revision !== item.revision) throw new FileError("A selected file changed. Refresh and try again.", 409); return row; });
    const used = usages(db, rows);
    const referenced = rows.find((row) => used.get(row.id)?.length);
    if (referenced) throw new FileError(`“${referenced.file_name}” is in use. Remove its references before deleting.`, 409);
    for (const row of rows) db.prepare(`DELETE FROM ${fileTable(row)} WHERE id = ?`).run(row.id);
    db.exec("COMMIT");
  } catch (cause) { db.exec("ROLLBACK"); throw cause; }
}
export function downloadDisposition(name: string) {
  const encoded = encodeURIComponent(safeName(name)).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="download"; filename*=UTF-8''${encoded}`;
}
