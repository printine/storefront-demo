"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { StoreProduct } from "@/lib/server/products";
import { Tag } from "@/components/admin/ui";

const sourceLabel = { model: "Printine model", design_product: "Design work", manual: "Manual" };
const modeLabel = { full_custom: "Full Custom", easy_customize: "Easy Customize", ready_to_buy: "Ready to buy", standard: "Standard" };

export default function ProductsPage() {
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { adminRequest<{ products: StoreProduct[] }>("/products").then((result) => setProducts(result.products)).catch((cause) => setError(cause.message)); }, []);
  const rows = useMemo(() => products.filter((product) => `${product.title} ${product.slug} ${product.variants.map((item) => item.sku).join(" ")}`.toLowerCase().includes(query.toLowerCase())), [products, query]);

  return <section className="products-page">
    <div className="head"><div><div className="eyebrow">CATALOG <span>·</span> STORE PRODUCTS</div><h1>Products</h1><p className="muted">One product library for Printine models, design works, and regular products.</p></div><Link className="btn primary" href="/admin/products/new">+ Add product</Link></div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    <div className="panel"><div className="toolbar"><b>{products.length} products</b><input className="input search" aria-label="Search products" placeholder="Search title, slug or SKU…" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      <div className="table-scroll"><table><thead><tr><th>Product</th><th>Source</th><th>Customer experience</th><th>SKUs</th><th>From</th><th>Status</th></tr></thead><tbody>{rows.map((product) => {
        const prices = product.variants.map((variant) => variant.priceCents).filter((price): price is number => price !== null);
        return <tr key={product.id}><td><Link className="product-cell" href={`/admin/products/${product.id}`}><span className="product-swatch">{product.title.charAt(0)}</span><span><b>{product.title}</b><small>{product.slug}</small></span></Link></td><td>{sourceLabel[product.sourceKind]}</td><td>{modeLabel[product.customizationMode]}</td><td>{product.variants.length}</td><td>{prices.length ? `$${(Math.min(...prices) / 100).toFixed(2)}` : "Set price"}</td><td><Tag tone={product.status === "published" ? "green" : "neutral"}>{product.status}</Tag></td></tr>;
      })}{rows.length === 0 ? <tr><td colSpan={6} className="empty-table">{products.length ? "No matching products." : "No products yet. Choose a source to add one."}</td></tr> : null}</tbody></table></div>
    </div>
  </section>;
}
