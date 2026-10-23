import { MAX_BULK_PRODUCTS, type ProductBulkStatus, type ProductBulkStatusItem, type ProductBulkStatusResult } from "../admin/product-bulk-status";
import { databaseTransaction } from "./database-transaction";
import { getDb } from "./db";
import { applyProductPublicationConnection, getProduct, getProductsByIds, ProductError, validateProductPublication, type StoreProduct } from "./products";
import { PrintineApiError } from "./printine";
import { withProductSourceReads } from "./product-source-reads";

type StatusRow = { id: string; title: string; status: ProductBulkStatus; updated_at: number };
const failed = (id: string, title: string, error: string): ProductBulkStatusItem => ({ id, title, outcome: "failed", status: null, updatedAt: null, error });
const unchanged = (row: StatusRow): ProductBulkStatusItem => ({ id: row.id, title: row.title, outcome: "unchanged", status: row.status, updatedAt: row.updated_at });
const publicationSnapshot = (product: StoreProduct) => JSON.stringify([product.sourceKind, product.customizationMode, product.sourceId, product.sourceVersion,
  product.sourceModelId, product.sourceAppId, product.sourceEnvironment, product.variants]);

function unpublishProducts(ids: string[]): ProductBulkStatusItem[] {
  const db = getDb();
  return databaseTransaction(db, () => {
    const rows = new Map<string, StatusRow>();
    // Status-only reads do not hydrate variants, media or designs.
    for (let offset = 0; offset < ids.length; offset += 80) {
      const batch = ids.slice(offset, offset + 80);
      for (const row of db.prepare(`SELECT id,title,status,updated_at FROM store_products WHERE id IN (${batch.map(() => "?").join(",")})`).all(...batch) as StatusRow[]) rows.set(row.id, row);
    }
    const changedIds = ids.filter(id => rows.get(id)?.status === "published"), timestamp = Math.floor(Date.now() / 1000);
    for (let offset = 0; offset < changedIds.length; offset += 80) {
      const batch = changedIds.slice(offset, offset + 80);
      db.prepare(`UPDATE store_products SET status='draft',updated_at=? WHERE id IN (${batch.map(() => "?").join(",")}) AND status='published'`).run(timestamp, ...batch);
    }
    return ids.map(id => {
      const row = rows.get(id);
      return !row ? failed(id, id, "Product no longer exists. Refresh the list.") : row.status === "draft" ? unchanged(row)
        : { id, title: row.title, outcome: "updated", status: "draft", updatedAt: timestamp };
    });
  });
}

async function publishProducts(ids: string[]): Promise<ProductBulkStatusItem[]> {
  const db = getDb(), products = new Map(getProductsByIds(ids).map(product => [product.id, product]));
  const items: ProductBulkStatusItem[] = new Array(ids.length), startedAt = Date.now();
  let cursor = 0, unavailable: string | null = null;
  await withProductSourceReads(async () => {
    const worker = async () => {
      while (cursor < ids.length) {
        const index = cursor++, id = ids[index], product = products.get(id);
        if (!product) { items[index] = failed(id, id, "Product no longer exists. Refresh the list."); continue; }
        try {
          const current = db.prepare("SELECT id,title,status,updated_at FROM store_products WHERE id=?").get(id) as StatusRow | undefined;
          if (!current) throw new ProductError("Product no longer exists. Refresh the list.", 404);
          if (current.status === "published") { items[index] = unchanged(current); continue; }
          if (product.sourceKind !== "manual" && unavailable) throw new ProductError(unavailable, 503);
          if (Date.now() - startedAt > 25000) throw new ProductError("Not processed within this batch. Retry the remaining products.", 503);
          const connection = await validateProductPublication(product);
          items[index] = databaseTransaction(db, () => {
            const stored = getProduct(id);
            if (!stored) throw new ProductError("Product no longer exists. Refresh the list.", 404);
            if (stored.status === "published") return unchanged({ id, title: stored.title, status: stored.status, updated_at: stored.updatedAt });
            if (publicationSnapshot(stored) !== publicationSnapshot(product)) throw new ProductError("Product prices or source changed while publishing. Refresh and retry.", 409);
            if (connection) applyProductPublicationConnection(db, product, connection, stored);
            const timestamp = Math.floor(Date.now() / 1000);
            // Preserve all merchant content, prices, variant IDs, media and frozen orders.
            db.prepare("UPDATE store_products SET status='published',updated_at=? WHERE id=?").run(timestamp, id);
            return { id, title: stored.title, outcome: "updated", status: "published", updatedAt: timestamp };
          });
        } catch (cause) {
          if (cause instanceof PrintineApiError && [401, 403, 429, 500, 502, 503, 504].includes(cause.status)) unavailable = "Printine validation is unavailable. Check the connection and retry the remaining products.";
          items[index] = failed(id, product.title, cause instanceof ProductError || cause instanceof PrintineApiError ? cause.message : "Could not update this product. Refresh and retry.");
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, ids.length) }, () => worker()));
  });
  return items;
}

export async function bulkProductStatus(productIds: unknown, status: unknown): Promise<ProductBulkStatusResult> {
  if (!Array.isArray(productIds) || !productIds.length || productIds.length > MAX_BULK_PRODUCTS ||
    productIds.some(id => typeof id !== "string" || !/^[a-zA-Z0-9._~:-]{1,160}$/.test(id)) || new Set(productIds).size !== productIds.length ||
    (status !== "draft" && status !== "published")) throw new ProductError(`Select 1–${MAX_BULK_PRODUCTS} different products and choose Publish or Unpublish.`);
  const ids = productIds as string[];
  const items = status === "draft" ? unpublishProducts(ids) : await publishProducts(ids);
  return { status, items, updated: items.filter(item => item.outcome === "updated").length,
    unchanged: items.filter(item => item.outcome === "unchanged").length, failed: items.filter(item => item.outcome === "failed").length };
}
