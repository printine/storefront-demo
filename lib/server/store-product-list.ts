import { getDb } from "./db";
import { connectionStatus } from "./printine";
import { getProductsByIds, type ProductMode } from "./products";
import { storefrontProduct } from "../storefront-products";
import { error, json } from "./http";

const TYPES = new Set(["all", "easy_customize", "full_custom", "ready_to_buy", "standard"]);
const SORTS = {
  featured: "p.updated_at DESC, p.id DESC",
  newest: "p.updated_at DESC, p.id DESC",
  "price-asc": "v.price_cents ASC, p.updated_at DESC, p.id DESC",
  "price-desc": "v.price_cents DESC, p.updated_at DESC, p.id DESC",
} as const;
const PARAMETERS = new Set(["page", "pageSize", "q", "category", "collection", "type", "min", "max", "sort"]);

class ProductListQueryError extends Error {}

export type ProductListQuery = {
  page: number;
  pageSize: number;
  q: string | null;
  category: string | null;
  collection: string | null;
  type: ProductMode | "all";
  minCents: number | null;
  maxCents: number | null;
  sort: keyof typeof SORTS;
};

function integer(value: string | null, fallback: number, maximum: number, name: string) {
  if (value === null) return fallback;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > maximum) {
    throw new ProductListQueryError(`Invalid ${name}.`);
  }
  return Number(value);
}

function text(value: string | null, maximum: number, name: string) {
  const result = value?.trim() || null;
  if (result && (result.length > maximum || /[\u0000-\u001f\u007f]/.test(result))) {
    throw new ProductListQueryError(`Invalid ${name}.`);
  }
  return result;
}

function price(value: string | null) {
  if (value === null || value.trim() === "") return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new ProductListQueryError("Invalid price.");
  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) throw new ProductListQueryError("Invalid price.");
  return cents;
}

export function parseProductListQuery(query: URLSearchParams): ProductListQuery {
  for (const key of query.keys()) {
    if (!PARAMETERS.has(key) || query.getAll(key).length !== 1) {
      throw new ProductListQueryError("Unknown or repeated product filter.");
    }
  }
  const type = query.get("type") ?? "all";
  const sort = query.get("sort") ?? "featured";
  if (!TYPES.has(type) || !Object.hasOwn(SORTS, sort)) throw new ProductListQueryError("Invalid product filters.");
  const minCents = price(query.get("min")), maxCents = price(query.get("max"));
  if (minCents !== null && maxCents !== null && minCents > maxCents) {
    throw new ProductListQueryError("Minimum price must be less than or equal to maximum price.");
  }
  const category = text(query.get("category"), 200, "category");
  return {
    page: integer(query.get("page"), 1, 100000, "page"),
    pageSize: integer(query.get("pageSize"), 24, 100, "pageSize"),
    q: text(query.get("q"), 120, "search"),
    category: category?.toLowerCase() === "all" ? null : category,
    collection: text(query.get("collection"), 200, "collection"),
    type: type as ProductListQuery["type"],
    minCents, maxCents, sort: sort as ProductListQuery["sort"],
  };
}

function taxonomyId(table: "catalog_categories" | "catalog_collections", value: string) {
  return (getDb().prepare(`SELECT id FROM ${table} WHERE status='active' AND (id=? OR slug=? OR name=?)
    ORDER BY CASE WHEN id=? THEN 0 WHEN slug=? THEN 1 ELSE 2 END, sort_order, id LIMIT 1`)
    .get(value, value, value, value, value) as { id: string } | undefined)?.id;
}

/** Filter/count/page in SQLite; hydrate variants and media only for this page. */
export function listStoreProducts(query: ProductListQuery) {
  const db = getDb(), current = connectionStatus();
  const where = ["p.status='published'", "(p.source_kind='manual' OR (?=1 AND p.source_app_id=? AND p.source_environment=?))"];
  const values: (string | number | null)[] = [current.connected ? 1 : 0, current.appId ?? null, current.environment ?? null];
  if (query.type !== "all") { where.push("p.customization_mode=?"); values.push(query.type); }
  if (query.q) {
    where.push(`(instr(lower(p.title), lower(?))>0 OR instr(lower(p.slug), lower(?))>0 OR EXISTS (
      SELECT 1 FROM store_product_variants search_variant WHERE search_variant.product_id=p.id
        AND search_variant.status='active' AND instr(lower(search_variant.sku), lower(?))>0))`);
    values.push(query.q, query.q, query.q);
  }
  if (query.category) {
    const id = taxonomyId("catalog_categories", query.category);
    if (!id) where.push("0");
    else {
      where.push(`p.id IN (WITH RECURSIVE selected(id) AS (
        SELECT id FROM catalog_categories WHERE id=? AND status='active'
        UNION SELECT child.id FROM catalog_categories child JOIN selected parent ON child.parent_id=parent.id WHERE child.status='active'
      ) SELECT link.product_id FROM catalog_category_products link JOIN selected ON link.category_id=selected.id)`);
      values.push(id);
    }
  }
  if (query.collection) {
    const id = taxonomyId("catalog_collections", query.collection);
    if (!id) where.push("0");
    else { where.push("EXISTS (SELECT 1 FROM catalog_collection_products link WHERE link.product_id=p.id AND link.collection_id=?)"); values.push(id); }
  }
  if (query.minCents !== null) { where.push("v.price_cents>=?"); values.push(query.minCents); }
  if (query.maxCents !== null) { where.push("v.price_cents<=?"); values.push(query.maxCents); }
  // Match storefrontProduct: at least one active variant, all active variants priced.
  const from = `FROM store_products p JOIN (
    SELECT product_id, MIN(price_cents) AS price_cents FROM store_product_variants
    WHERE status='active' GROUP BY product_id HAVING COUNT(*)=COUNT(price_cents)
  ) v ON v.product_id=p.id WHERE ${where.join(" AND ")}`;
  const total = (db.prepare(`SELECT COUNT(*) AS total ${from}`).get(...values) as { total: number }).total;
  const ids = (db.prepare(`SELECT p.id ${from} ORDER BY ${SORTS[query.sort]} LIMIT ? OFFSET ?`)
    .all(...values, query.pageSize, (query.page - 1) * query.pageSize) as { id: string }[]).map(row => row.id);
  const byId = new Map(getProductsByIds(ids).map(product => [product.id, product]));
  const products = ids.flatMap(id => {
    const source = byId.get(id), card = source && storefrontProduct(source);
    if (!source || !card) return [];
    return [{
      id: card.id, slug: card.slug, title: card.title, imageUrl: card.imageUrl,
      sourceKind: card.sourceKind, customizationMode: card.customizationMode,
      priceCents: card.priceCents, activeVariantCount: card.activeVariantCount,
      variants: source.variants.filter(variant => variant.status === "active" && variant.priceCents !== null)
        .map(variant => ({ id: variant.id, title: variant.title, priceCents: variant.priceCents })),
    }];
  });
  const totalPages = Math.ceil(total / query.pageSize);
  return { products, page: query.page, pageSize: query.pageSize, total, totalPages, hasMore: query.page < totalPages };
}

export function paginatedProductResponse(request: Request) {
  try {
    return json(listStoreProducts(parseProductListQuery(new URL(request.url).searchParams)));
  } catch (cause) {
    if (cause instanceof ProductListQueryError) return error(cause.message, 400);
    throw cause;
  }
}
