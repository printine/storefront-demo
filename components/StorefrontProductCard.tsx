import { ProductCardImage } from "./ProductCardImage";
import Link from "next/link";
import type { StorefrontProduct } from "@/lib/storefront-products";

const modeLabels = {
  full_custom: "Full Custom",
  easy_customize: "Easy Customize",
  ready_to_buy: "Ready to buy",
  standard: "Store product",
};

export function StorefrontProductCard({ product }: { product: StorefrontProduct }) {
  return <Link className="p printine-store-card" href={`/products/printine/${encodeURIComponent(product.slug)}`}>
    <div className="pi">
      <span className="product-badge">{modeLabels[product.customizationMode]}</span>
      {product.imageUrl ? <ProductCardImage key={product.imageUrl} src={product.imageUrl} placeholder={product.title.charAt(0)} /> : <span className="printine-store-placeholder" aria-hidden="true">{product.title.charAt(0)}</span>}
      <span className="product-arrow" aria-hidden="true">↗</span>
    </div>
    <div className="product-card__meta"><span>{product.sourceKind === "manual" ? "Canvas & Co." : "Printine"}</span><span>{product.activeVariantCount} SKU{product.activeVariantCount === 1 ? "" : "s"}</span></div>
    <h3>{product.title}</h3>
    <div className="product-card__price">From ${(product.priceCents / 100).toFixed(2)}</div>
  </Link>;
}
