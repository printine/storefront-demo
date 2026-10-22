import type { NextRequest } from "next/server";
import { listCategories, listCollections } from "@/lib/server/catalog";
import { publishedStorefrontProducts } from "@/lib/server/products";
import { filterStorefrontProducts, storefrontProduct, type StorefrontFilters } from "@/lib/storefront-products";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES = new Set(["all", "easy_customize", "full_custom", "ready_to_buy", "standard"]);
const SORTS = new Set(["featured", "price-asc", "price-desc", "newest"]);

function price(value: string | null) {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Public product-list read used by the mobile client.
 *
 * The web shop currently filters the published SQLite candidates locally. This
 * route exposes the same candidate set with the same category/collection/type,
 * price and sort semantics, without admin or source identifiers.
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const categories = listCategories().filter((category) => category.status === "active");
  const collections = listCollections().filter((collection) => collection.status === "active");
  const sourceProducts = publishedStorefrontProducts();
  const products = sourceProducts
    .map(storefrontProduct)
    .filter((product): product is NonNullable<typeof product> => product !== null);
  const type = query.get("type") ?? "all";
  const sort = query.get("sort") ?? "featured";
  if (!TYPES.has(type) || !SORTS.has(sort)) {
    return error("Invalid product filters.", 400);
  }
  const filters: StorefrontFilters = {
    category: query.get("category") ?? "All",
    collection: query.get("collection"),
    type: type as StorefrontFilters["type"],
    minPrice: price(query.get("min")),
    maxPrice: price(query.get("max")),
    sort: sort as StorefrontFilters["sort"],
  };
  if (filters.minPrice !== null && filters.maxPrice !== null && filters.minPrice > filters.maxPrice) {
    return error("Minimum price must be less than or equal to maximum price.", 400);
  }
  const activeVariants = new Map(
    sourceProducts.map((product) => [
      product.id,
      product.variants
        .filter((variant) => variant.status === "active" && variant.priceCents !== null)
        .map((variant) => ({
          id: variant.id,
          title: variant.title,
          priceCents: variant.priceCents,
        })),
    ]),
  );
  const list = filterStorefrontProducts(products, categories, collections, filters)
    .map((product) => ({
      id: product.id,
      slug: product.slug,
      title: product.title,
      imageUrl: product.imageUrl,
      sourceKind: product.sourceKind,
      customizationMode: product.customizationMode,
      priceCents: product.priceCents,
      activeVariantCount: product.activeVariantCount,
      variants: activeVariants.get(product.id) ?? [],
    }));
  return json({ products: list });
}
