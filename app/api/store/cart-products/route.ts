import { paginatedProductResponse } from "@/lib/server/store-product-list";
import { json } from "@/lib/server/http";
import { listProducts } from "@/lib/server/products";
import type { PurchasableProduct } from "@/lib/cart-catalog";
import { storefrontProduct } from "@/lib/storefront-products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  // Bare requests remain compatible with existing Web and native cart readers.
  if (new URL(request.url).search) return paginatedProductResponse(request);
  const products: PurchasableProduct[] = listProducts()
    .filter((product) => product.status === "published" &&
      (product.sourceKind === "manual" || (product.sourceKind === "model" && product.customizationMode === "full_custom") ||
        (product.sourceKind === "design_product" && ["easy_customize", "ready_to_buy"].includes(product.customizationMode))))
    .map((product) => ({
      id: product.id, slug: product.slug, title: product.title, imageUrl: storefrontProduct(product)?.imageUrl ?? null,
      sourceKind: product.sourceKind as PurchasableProduct["sourceKind"], customizationMode: product.customizationMode as PurchasableProduct["customizationMode"],
      variants: product.variants.filter((variant) => variant.status === "active" && variant.priceCents !== null)
        .map((variant) => ({ id: variant.id, title: variant.title, priceCents: variant.priceCents! })),
    })).filter((product) => product.variants.length > 0);
  return json({ products });
}
