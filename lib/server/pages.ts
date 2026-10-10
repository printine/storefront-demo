import { randomUUID } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import { type StorePage, type PagesResult } from "../pages";
import { getDb } from "./db";
import { withTransaction } from "./catalog";
import { descriptionImageIds, sanitizeProductDescriptionHtml } from "./product-description";

type Row = { id: string; title: string; slug: string; content_html: string; content_text: string; visibility: "visible" | "hidden"; publish_at: number | null; seo_title: string; seo_description: string; revision: number; created_at: number; updated_at: number };
export class PageError extends Error { constructor(message: string, public status = 400) { super(message); } }
const now = () => Math.floor(Date.now() / 1000);
const hydrate = (row: Row): StorePage => ({ id: row.id, title: row.title, slug: row.slug, contentHtml: row.content_html, contentText: row.content_text, visibility: row.visibility, publishAt: row.publish_at, seoTitle: row.seo_title, seoDescription: row.seo_description, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at });
export function getPage(id: string, db = getDb()): StorePage | null {
  const row = db.prepare("SELECT * FROM store_pages WHERE id = ?").get(id) as Row | undefined;
  return row ? hydrate(row) : null;
}
export function getPageBySlug(slug: string, db = getDb()): StorePage | null {
  const row = db.prepare("SELECT * FROM store_pages WHERE slug = ?").get(slug) as Row | undefined;
  return row ? hydrate(row) : null;
}
export function getPublicPage(slug: string, db = getDb(), timestamp = now()): StorePage | null {
  const page = getPageBySlug(slug, db);
  return page?.visibility === "visible" && (page.publishAt === null || page.publishAt <= timestamp) ? page : null;
}
export function listPublicPages(db = getDb(), timestamp = now()): StorePage[] {
  return (db.prepare("SELECT * FROM store_pages WHERE visibility = 'visible' AND (publish_at IS NULL OR publish_at <= ?) ORDER BY slug").all(timestamp) as Row[]).map(hydrate);
}
export function listPages(params: URLSearchParams, db = getDb()): PagesResult {
  const query = (params.get("q") ?? "").trim().slice(0, 100);
  const clauses: string[] = []; const values: (string | number)[] = [];
  if (query) { clauses.push("(title LIKE ? ESCAPE '\\' OR content_text LIKE ? ESCAPE '\\')"); const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`; values.push(pattern, pattern); }
  const status = params.get("visibility");
  if (status === "hidden") clauses.push("visibility = 'hidden'");
  if (status === "visible") { clauses.push("visibility = 'visible' AND (publish_at IS NULL OR publish_at <= ?)"); values.push(now()); }
  if (status === "scheduled") { clauses.push("visibility = 'visible' AND publish_at > ?"); values.push(now()); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = (db.prepare(`SELECT count(*) AS count FROM store_pages ${where}`).get(...values) as { count: number }).count;
  const pageSize = 30;
  const page = Math.min(Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1), Math.max(1, Math.ceil(total / pageSize)));
  const order = params.get("sort") === "title" ? "title COLLATE NOCASE, id" : "updated_at DESC, id";
  const rows = db.prepare(`SELECT * FROM store_pages ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...values, pageSize, (page - 1) * pageSize) as Row[];
  return { pages: rows.map(hydrate), total, page, pageSize };
}
export function savePage(input: Record<string, unknown>, id: string | null, db = getDb()): StorePage {
  return withTransaction(db, () => {
    const existing = id ? getPage(id, db) : null;
    if (id && !existing) throw new PageError("Page not found.", 404);
    if (existing && input.revision !== existing.revision) throw new PageError("This page changed in another window. Reload before saving.", 409);
    if (typeof input.title !== "string" || !input.title.trim() || input.title.trim().length > 150) throw new PageError("Enter a title of up to 150 characters.");
    if (typeof input.slug !== "string" || input.slug.length > 100 || !/^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(input.slug) || input.slug !== input.slug.toLowerCase()) throw new PageError("Use a URL handle with lowercase letters, numbers, and hyphens (up to 100 characters).");
    if (input.visibility !== "visible" && input.visibility !== "hidden") throw new PageError("Choose Visible or Hidden.");
    if (input.publishAt !== null && (!Number.isSafeInteger(input.publishAt) || (input.publishAt as number) <= 0 || (input.publishAt as number) > 4102444800)) throw new PageError("Choose a valid publication date before 2100.");
    if (typeof input.contentHtml !== "string" || input.contentHtml.length > 250000) throw new PageError("Page content is too long.");
    const contentHtml = sanitizeProductDescriptionHtml(input.contentHtml);
    const contentText = sanitizeHtml(contentHtml.replace(/<(?:br|\/p|\/h[23]|\/li|\/tr)[^>]*>/gi, "\n"), { allowedTags: [], allowedAttributes: {} }).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n\s*\n/g, "\n").trim();
    if (contentText.length > 50000) throw new PageError("Page content must be 50,000 characters or fewer.");
    for (const [field, limit] of [["seoTitle", 70], ["seoDescription", 320]] as const) if (typeof input[field] !== "string" || input[field].length > limit) throw new PageError(`Search engine ${field === "seoTitle" ? "title" : "description"} must be ${limit} characters or fewer.`);
    for (const imageId of descriptionImageIds(contentHtml)) if (!db.prepare("SELECT 1 FROM catalog_images WHERE id = ?").get(imageId)) throw new PageError("An image in this page no longer exists. Choose another image.", 409);
    const pageId = id ?? `page_${randomUUID()}`;
    if (db.prepare("SELECT 1 FROM store_pages WHERE slug = ? AND id <> ?").get(input.slug, pageId)) throw new PageError("That URL handle is already in use.", 409);
    const publishAt = input.visibility === "hidden" ? null : input.publishAt as number | null;
    const values = [input.title.trim(), input.slug, contentHtml, contentText, input.visibility, publishAt, (input.seoTitle as string).trim(), (input.seoDescription as string).trim(), now()];
    if (existing) db.prepare("UPDATE store_pages SET title = ?, slug = ?, content_html = ?, content_text = ?, visibility = ?, publish_at = ?, seo_title = ?, seo_description = ?, updated_at = ?, revision = revision + 1 WHERE id = ?").run(...values, pageId);
    else {
      if ((db.prepare("SELECT count(*) AS count FROM store_pages").get() as { count: number }).count >= 1000) throw new PageError("You can create up to 1,000 pages.");
      db.prepare("INSERT INTO store_pages (title, slug, content_html, content_text, visibility, publish_at, seo_title, seo_description, updated_at, id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(...values, pageId, now());
    }
    for (const imageId of descriptionImageIds(contentHtml)) db.prepare("UPDATE catalog_images SET retained = 1 WHERE id = ?").run(imageId);
    return getPage(pageId, db)!;
  });
}
export function bulkPages(input: Record<string, unknown>, db = getDb()) {
  if (!["visible", "hidden", "delete"].includes(input.action as string)) throw new PageError("Choose a page action.");
  const selection = input.pages;
  if (!Array.isArray(selection) || !selection.length || selection.length > 100 || selection.some((item) => !item || typeof item.id !== "string" || !Number.isSafeInteger(item.revision)) || new Set(selection.map((item) => item.id)).size !== selection.length) throw new PageError("Select up to 100 different pages.");
  if (input.action === "delete" && input.confirmDelete !== true) throw new PageError("Confirm that you want to delete the selected pages.");
  return withTransaction(db, () => {
    const pages = selection.map((item) => { const page = getPage(item.id, db); if (!page || page.revision !== item.revision) throw new PageError("A selected page changed or was removed. Reload before trying again.", 409); return page; });
    for (const page of pages) {
      if (input.action === "delete") db.prepare("DELETE FROM store_pages WHERE id = ?").run(page.id);
      else db.prepare("UPDATE store_pages SET visibility = ?, publish_at = NULL, updated_at = ?, revision = revision + 1 WHERE id = ?").run(input.action as string, now(), page.id);
    }
    return pages.length;
  });
}
