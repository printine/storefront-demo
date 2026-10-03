import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { PRODUCTS } from "../catalog";
import { getDb } from "./db";
import { imageUrl } from "./catalog-image";

export type CatalogStatus = "active" | "hidden";
export type Category = { id: string; name: string; slug: string; imageId: string | null; imageUrl: string | null; parentId: string | null; status: CatalogStatus; sortOrder: number; productIds: string[]; productCount: number };
export type Collection = { id: string; name: string; slug: string; imageId: string | null; imageUrl: string | null; description: string; status: CatalogStatus; sortOrder: number; productIds: string[]; productCount: number };

type CategoryRow = { id: string; name: string; slug: string; image_id: string | null; parent_id: string | null; status: CatalogStatus; sort_order: number };
type CollectionRow = { id: string; name: string; slug: string; image_id: string | null; description: string; status: CatalogStatus; sort_order: number };
type ProductLink = { owner_id: string; product_id: string };

export const catalogProducts = PRODUCTS.map(({ id, title, fromPrice }) => ({ id, title, fromPrice }));

export function slugFromName(name: string) {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function validSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function validProductIds(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > 1000 || new Set(value).size !== value.length) return false;
  const productIdSet = new Set([...PRODUCTS.map(({ id }) => id), ...(getDb().prepare("SELECT id FROM store_products").all() as { id: string }[]).map(({ id }) => id)]);
  return value.every((id) => typeof id === "string" && productIdSet.has(id));
}

export function withTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function replaceProductLinks(db: DatabaseSync, kind: "category" | "collection", id: string, productIds: string[]) {
  const table = kind === "category" ? "catalog_category_products" : "catalog_collection_products";
  const owner = kind === "category" ? "category_id" : "collection_id";
  db.prepare(`DELETE FROM ${table} WHERE ${owner} = ?`).run(id);
  const insert = db.prepare(`INSERT INTO ${table} (${owner}, product_id) VALUES (?, ?)`);
  for (const productId of productIds) insert.run(id, productId);
}

export function listCategories(db = getDb()): Category[] {
  const rows = db.prepare("SELECT id, name, slug, image_id, parent_id, status, sort_order FROM catalog_categories ORDER BY sort_order, name").all() as CategoryRow[];
  const links = db.prepare("SELECT category_id AS owner_id, product_id FROM catalog_category_products").all() as ProductLink[];
  const own = new Map(rows.map((row) => [row.id, links.filter((link) => link.owner_id === row.id).map((link) => link.product_id)]));
  const descendants = (id: string, seen = new Set<string>()): string[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    return [...(own.get(id) ?? []), ...rows.filter((row) => row.parent_id === id).flatMap((row) => descendants(row.id, seen))];
  };
  return rows.map((row) => ({
    id: row.id, name: row.name, slug: row.slug, imageId: row.image_id, imageUrl: imageUrl(row.image_id), parentId: row.parent_id, status: row.status, sortOrder: row.sort_order,
    productIds: own.get(row.id) ?? [], productCount: new Set(descendants(row.id)).size,
  }));
}

export function listCollections(db = getDb()): Collection[] {
  const rows = db.prepare("SELECT id, name, slug, image_id, description, status, sort_order FROM catalog_collections ORDER BY sort_order, name").all() as CollectionRow[];
  const links = db.prepare("SELECT collection_id AS owner_id, product_id FROM catalog_collection_products").all() as ProductLink[];
  return rows.map((row) => {
    const productIds = links.filter((link) => link.owner_id === row.id).map((link) => link.product_id);
    return { id: row.id, name: row.name, slug: row.slug, imageId: row.image_id, imageUrl: imageUrl(row.image_id), description: row.description, status: row.status, sortOrder: row.sort_order, productIds, productCount: productIds.length };
  });
}

export function newCatalogId(prefix: "cat" | "col") {
  return `${prefix}_${randomUUID()}`;
}

export function hasParentCycle(categories: Category[], id: string, parentId: string | null) {
  const byId = new Map(categories.map((category) => [category.id, category]));
  let current = parentId;
  const seen = new Set<string>();
  while (current) {
    if (current === id || seen.has(current)) return true;
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}
