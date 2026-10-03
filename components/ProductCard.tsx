import Link from "next/link";
import type { StoreProduct } from "@/lib/types";
import { money } from "@/lib/catalog";
import { ProductArtwork } from "@/components/ProductArtwork";

export function ProductCard({ product }: { product: StoreProduct }) {
  return (
    <Link href={`/products/${product.slug}`} className="p">
      <div className="pi">
        <span className="product-badge">{product.badge ?? "Customize it"}</span>
        <ProductArtwork kind={product.cardKind} />
        <span className="product-arrow" aria-hidden="true">↗</span>
      </div>
      <div className="product-card__meta">{product.category}<span>★ {product.rating.toFixed(1)}</span></div>
      <h3>{product.title}</h3>
      <div className="product-card__price">From {money(product.fromPrice)}</div>
    </Link>
  );
}
