import type { StoreProduct } from "@/lib/server/products";
import type { Category, Collection } from "@/lib/server/catalog";

export type StorefrontProduct = {
  id: string;
  slug: string;
  title: string;
  sourceKind: StoreProduct["sourceKind"];
  customizationMode: StoreProduct["customizationMode"];
  imageUrl: string | null;
  priceCents: number;
  activeVariantCount: number;
  categoryIds: string[];
  collectionIds: string[];
  updatedAt: number;
};

export function storefrontProduct(product: StoreProduct): StorefrontProduct | null {
  if (product.status !== "published") return null;
  const activeVariants = product.variants.filter((variant) => variant.status === "active");
  if (!activeVariants.length || activeVariants.some((variant) => variant.priceCents === null)) return null;
  return {
    id: product.id,
    slug: product.slug,
    title: product.title,
    sourceKind: product.sourceKind,
    customizationMode: product.customizationMode,
    imageUrl: product.imageUrls[0] ?? (product.sourceKind !== "manual" && !product.sourceImageHidden ? `/api/store/printine-images/${product.id}` : null),
    priceCents: Math.min(...activeVariants.map((variant) => variant.priceCents!)),
    activeVariantCount: activeVariants.length,
    categoryIds: product.categoryIds,
    collectionIds: product.collectionIds,
    updatedAt: product.updatedAt,
  };
}

export type StorefrontFilters = {
  category: string;
  collection: string | null;
  type: StorefrontProduct["customizationMode"] | "all";
  minPrice: number | null;
  maxPrice: number | null;
  sort: "featured" | "price-asc" | "price-desc" | "newest";
};

export function filterStorefrontProducts(products: StorefrontProduct[], categories: Category[], collections: Collection[], filters: StorefrontFilters) {
  const selectedCategory = categories.find((item) => item.slug === filters.category || item.name === filters.category);
  const selectedCollection = collections.find((item) => item.slug === filters.collection || item.name === filters.collection);
  const categoryIds = new Set<string>();
  if (selectedCategory) {
    const pending = [selectedCategory.id];
    while (pending.length) {
      const id = pending.pop()!;
      if (categoryIds.has(id)) continue;
      categoryIds.add(id);
      pending.push(...categories.filter((item) => item.parentId === id).map((item) => item.id));
    }
  }
  const filtered = products.filter((product) =>
    (filters.category === "All" || (selectedCategory ? product.categoryIds.some((id) => categoryIds.has(id)) : false)) &&
    (!filters.collection || (selectedCollection ? product.collectionIds.includes(selectedCollection.id) : false)) &&
    (filters.type === "all" || product.customizationMode === filters.type) &&
    (filters.minPrice === null || product.priceCents / 100 >= filters.minPrice) &&
    (filters.maxPrice === null || product.priceCents / 100 <= filters.maxPrice)
  );
  if (filters.sort === "price-asc") filtered.sort((a, b) => a.priceCents - b.priceCents);
  if (filters.sort === "price-desc") filtered.sort((a, b) => b.priceCents - a.priceCents);
  if (filters.sort === "newest") filtered.sort((a, b) => b.updatedAt - a.updatedAt);
  return filtered;
}
