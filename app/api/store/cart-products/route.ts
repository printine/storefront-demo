import { json } from "@/lib/server/http";
import { listProducts } from "@/lib/server/products";
import type { PurchasableProduct } from "@/lib/cart-catalog";

export const runtime = "nodejs";

export function GET() {
  const products: PurchasableProduct[] = listProducts()
    .filter((product) => product.sourceKind === "manual" && product.status === "published")
    .map((product) => ({
      id: product.id, slug: product.slug, title: product.title, imageUrl: product.imageUrls[0] ?? null,
      variants: product.variants.filter((variant) => variant.status === "active" && variant.priceCents !== null)
        .map((variant) => ({ id: variant.id, title: variant.title, priceCents: variant.priceCents! })),
    })).filter((product) => product.variants.length > 0);
  return json({ products });
}
