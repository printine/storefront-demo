import type { DatabaseSync } from "node:sqlite";

export const MAX_CATALOG_IMAGE_BYTES = 3 * 1024 * 1024;
export const imageUrl = (id: string | null) => id ? `/api/store/catalog-images/${id}` : null;
export const validImageId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);

export function imageMime(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return "image/png";
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export function imageExists(db: DatabaseSync, id: string | null) {
  return !id || Boolean(db.prepare("SELECT 1 FROM catalog_images WHERE id = ?").get(id));
}

export function retainImage(db: DatabaseSync, id: string | null) {
  if (id) db.prepare("UPDATE catalog_images SET retained = 1 WHERE id = ?").run(id);
}

export function deleteUnusedImage(db: DatabaseSync, id: string | null) {
  if (!id) return;
  db.prepare(`DELETE FROM catalog_images WHERE id = ? AND retained = 0
    AND NOT EXISTS (SELECT 1 FROM catalog_categories WHERE image_id = ?)
    AND NOT EXISTS (SELECT 1 FROM catalog_collections WHERE image_id = ?)
    AND NOT EXISTS (SELECT 1 FROM store_product_images WHERE image_id = ?)
    AND NOT EXISTS (SELECT 1 FROM store_products WHERE image_id = ?)`).run(id, id, id, id, id);
}

export function pruneAbandonedImages(db: DatabaseSync) {
  const cutoff = Math.floor(Date.now() / 1000) - 24 * 60 * 60;
  db.prepare(`DELETE FROM catalog_images WHERE created_at < ? AND retained = 0
    AND NOT EXISTS (SELECT 1 FROM catalog_categories WHERE image_id = catalog_images.id)
    AND NOT EXISTS (SELECT 1 FROM catalog_collections WHERE image_id = catalog_images.id)
    AND NOT EXISTS (SELECT 1 FROM store_product_images WHERE image_id = catalog_images.id)
    AND NOT EXISTS (SELECT 1 FROM store_products WHERE image_id = catalog_images.id)`).run(cutoff);
}
