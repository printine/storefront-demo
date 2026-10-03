"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { ProductCard } from "@/components/ProductCard";
import { PRODUCTS } from "@/lib/catalog";
import type { PersonalizationMode } from "@/lib/types";
import type { Category, Collection } from "@/lib/server/catalog";
import type { StoreProduct } from "@/lib/server/products";

const TYPES: { label: string; value: PersonalizationMode | "all" }[] = [
  { label: "All types", value: "all" },
  { label: "Easy Customize", value: "easy_customize" },
  { label: "Full Custom", value: "full_custom" },
  { label: "Ready to buy", value: "ready_to_buy" },
];

const SORTS = [
  { label: "Featured", value: "featured" },
  { label: "Price: low to high", value: "price-asc" },
  { label: "Price: high to low", value: "price-desc" },
  { label: "Popularity: low to high", value: "popular-asc" },
  { label: "Popularity: high to low", value: "popular-desc" },
] as const;

const PRICE_PRESETS = [
  { label: "Any price", min: null, max: null },
  { label: "Under $25", min: null, max: "24.99" },
  { label: "$25 to $50", min: "25", max: "50" },
  { label: "$50 to $100", min: "50", max: "100" },
  { label: "Over $100", min: "100.01", max: null },
] as const;

function validPrice(value: string | null) {
  if (value === null || value.trim() === "") return null;
  const price = Number(value);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

export function ShopClient({ categories, collections, connectedProducts }: { categories: Category[]; collections: Collection[]; connectedProducts: StoreProduct[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const category = params.get("category") ?? "All";
  const collection = params.get("collection");
  const requestedType = params.get("type");
  const type = TYPES.find((item) => item.value === requestedType)?.value ?? "all";
  const requestedSort = params.get("sort");
  const sort = SORTS.find((item) => item.value === requestedSort)?.value ?? "featured";
  const minPrice = validPrice(params.get("min"));
  const maxPrice = validPrice(params.get("max"));
  const [priceError, setPriceError] = useState("");
  const [openFilter, setOpenFilter] = useState<"price" | "type" | "sort" | null>(null);
  const selectedPrice = PRICE_PRESETS.find((preset) => validPrice(preset.min) === minPrice && validPrice(preset.max) === maxPrice)?.label ?? "Custom";

  function shopHref(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    return query ? `/shop?${query}` : "/shop";
  }

  function applyPrice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const min = String(form.get("min") ?? "").trim();
    const max = String(form.get("max") ?? "").trim();
    if (min && max && Number(min) > Number(max)) {
      setPriceError("Minimum price must be less than or equal to maximum price.");
      return;
    }
    setPriceError("");
    setOpenFilter(null);
    router.push(shopHref({ min: min || null, max: max || null }), { scroll: false });
  }

  function selectPrice(min: string | null, max: string | null) {
    setPriceError("");
    setOpenFilter(null);
    router.push(shopHref({ min, max }), { scroll: false });
  }

  const list = useMemo(() => {
    const selectedCategory = categories.find((item) => item.slug === category || item.name === category);
    const selectedCollection = collections.find((item) => item.slug === collection || item.name === collection);
    const categoryIds = new Set<string>();
    if (selectedCategory) {
      const pending = [selectedCategory.id];
      while (pending.length) {
        const id = pending.pop()!;
        for (const item of categories.filter((candidate) => candidate.id === id)) item.productIds.forEach((productId) => categoryIds.add(productId));
        pending.push(...categories.filter((item) => item.parentId === id).map((item) => item.id));
      }
    }
    const filtered = PRODUCTS.filter((product) => {
      const matchesCategory = category === "All" || (selectedCategory ? categoryIds.has(product.id) : false);
      const matchesCollection = !collection || (selectedCollection ? selectedCollection.productIds.includes(product.id) : false);
      return matchesCategory &&
        matchesCollection &&
        (type === "all" || product.personalizationModes.includes(type)) &&
        (minPrice === null || product.fromPrice >= minPrice) &&
        (maxPrice === null || product.fromPrice <= maxPrice);
    });

    if (sort === "price-asc") filtered.sort((a, b) => a.fromPrice - b.fromPrice);
    if (sort === "price-desc") filtered.sort((a, b) => b.fromPrice - a.fromPrice);
    if (sort === "popular-asc") filtered.sort((a, b) => a.reviews - b.reviews);
    if (sort === "popular-desc") filtered.sort((a, b) => b.reviews - a.reviews);
    return filtered;
  }, [category, collection, categories, collections, type, minPrice, maxPrice, sort]);

  const connectedList = connectedProducts.filter((product) => {
    const selectedCategory = categories.find((item) => item.slug === category || item.name === category);
    const selectedCollection = collections.find((item) => item.slug === collection || item.name === collection);
    const price = Math.min(...product.variants.filter((variant) => variant.status === "active" && variant.priceCents !== null).map((variant) => variant.priceCents!)) / 100;
    return (category === "All" || Boolean(selectedCategory?.productIds.includes(product.id))) &&
      (!collection || Boolean(selectedCollection?.productIds.includes(product.id))) &&
      (type === "all" || product.customizationMode === type) &&
      (minPrice === null || price >= minPrice) && (maxPrice === null || price <= maxPrice);
  }).sort((a, b) => {
    const price = (item: StoreProduct) => Math.min(...item.variants.filter((variant) => variant.status === "active" && variant.priceCents !== null).map((variant) => variant.priceCents!));
    return sort === "price-asc" ? price(a) - price(b) : sort === "price-desc" ? price(b) - price(a) : 0;
  });
  const filters = [{ name: "All", slug: "All", imageUrl: null }, ...categories.map(({ name, slug, imageUrl }) => ({ name, slug, imageUrl }))];
  const hasRefinements = type !== "all" || minPrice !== null || maxPrice !== null || sort !== "featured";

  return (
    <div className="w">
      <div className="shophead">
        <div className="ey">The collection / {category === "All" ? "All products" : categories.find((item) => item.slug === category || item.name === category)?.name ?? category}</div>
        <h1 className="title">Find your next <em>favorite.</em></h1>
        <p>Pick a starting point, then make it unmistakably yours.</p>
      </div>
      <nav className="filters" aria-label="Product categories">
        {filters.map((f) => (
          <Link key={f.slug} href={shopHref({ category: f.slug === "All" ? null : f.slug })} className={category === f.slug || category === f.name ? "on" : ""} aria-current={category === f.slug || category === f.name ? "page" : undefined}>{f.imageUrl ? <Image src={f.imageUrl} alt="" width={22} height={22} unoptimized /> : null}{f.name}</Link>
        ))}
      </nav>
      {collections.length > 0 ? <nav className="collection-filters" aria-label="Product collections"><span>Collections</span><Link href={shopHref({ collection: null })} className={!collection ? "on" : ""}>All</Link>{collections.map((item) => <Link key={item.id} href={shopHref({ collection: item.slug })} className={collection === item.slug || collection === item.name ? "on" : ""}>{item.imageUrl ? <Image src={item.imageUrl} alt="" width={24} height={24} unoptimized /> : null}{item.name}</Link>)}</nav> : null}
      <div className="shop-controls" onKeyDown={(event) => { if (event.key === "Escape") setOpenFilter(null); }}>
        <div className="filter-popover">
          <button type="button" className={`filter-pill${minPrice !== null || maxPrice !== null ? " is-active" : ""}`} aria-expanded={openFilter === "price"} aria-controls="price-filter-menu" onClick={() => setOpenFilter(openFilter === "price" ? null : "price")}>Price ($) <span className="filter-chevron" aria-hidden="true" /></button>
          {openFilter === "price" && <div className="filter-menu filter-menu--price" id="price-filter-menu">
            <strong className="filter-menu__title">Price ($)</strong>
            {PRICE_PRESETS.map((preset) => <button type="button" key={preset.label} className={`filter-option${selectedPrice === preset.label ? " is-selected" : ""}`} aria-pressed={selectedPrice === preset.label} onClick={() => selectPrice(preset.min, preset.max)}><span className="filter-radio" aria-hidden="true" />{preset.label}</button>)}
            <div className={`filter-option filter-option--custom${selectedPrice === "Custom" ? " is-selected" : ""}`}><span className="filter-radio" aria-hidden="true" />Custom</div>
            <form className="price-custom-form" onSubmit={applyPrice} key={`${minPrice ?? ""}-${maxPrice ?? ""}`}>
              <label><span className="sr-only">Minimum price</span><input name="min" type="number" min="0" step="0.01" placeholder="Low" defaultValue={minPrice ?? ""} aria-label="Minimum price" /></label>
              <span>to</span>
              <label><span className="sr-only">Maximum price</span><input name="max" type="number" min="0" step="0.01" placeholder="High" defaultValue={maxPrice ?? ""} aria-label="Maximum price" /></label>
              <button type="submit" aria-label="Apply custom price range">→</button>
            </form>
            {priceError && <p className="err" role="alert">{priceError}</p>}
          </div>}
        </div>
        <div className="filter-popover">
          <button type="button" className={`filter-pill${type !== "all" ? " is-active" : ""}`} aria-expanded={openFilter === "type"} aria-controls="type-filter-menu" onClick={() => setOpenFilter(openFilter === "type" ? null : "type")}>{type === "all" ? "Customize type" : TYPES.find((item) => item.value === type)?.label} <span className="filter-chevron" aria-hidden="true" /></button>
          {openFilter === "type" && <div className="filter-menu" id="type-filter-menu">
            <strong className="filter-menu__title">Customize type</strong>
            {TYPES.map((item) => <button type="button" key={item.value} className={`filter-option${type === item.value ? " is-selected" : ""}`} aria-pressed={type === item.value} onClick={() => { setOpenFilter(null); router.push(shopHref({ type: item.value === "all" ? null : item.value }), { scroll: false }); }}><span className="filter-radio" aria-hidden="true" />{item.label}</button>)}
          </div>}
        </div>
        <div className="filter-popover filter-popover--sort">
          <button type="button" className={`filter-pill${sort !== "featured" ? " is-active" : ""}`} aria-expanded={openFilter === "sort"} aria-controls="sort-filter-menu" onClick={() => setOpenFilter(openFilter === "sort" ? null : "sort")}>{sort === "featured" ? "Sort: Featured" : SORTS.find((item) => item.value === sort)?.label} <span className="filter-chevron" aria-hidden="true" /></button>
          {openFilter === "sort" && <div className="filter-menu filter-menu--sort" id="sort-filter-menu">
            <strong className="filter-menu__title">Sort by</strong>
            {SORTS.map((item) => <button type="button" key={item.value} className={`filter-option${sort === item.value ? " is-selected" : ""}`} aria-pressed={sort === item.value} onClick={() => { setOpenFilter(null); router.push(shopHref({ sort: item.value === "featured" ? null : item.value }), { scroll: false }); }}><span className="filter-radio" aria-hidden="true" />{item.label}</button>)}
          </div>}
        </div>
      </div>
      <div className="shop-results"><span>{list.length + connectedList.length} {list.length + connectedList.length === 1 ? "product" : "products"}{sort.startsWith("popular") && <small>Popularity is based on review count.</small>}</span>{hasRefinements ? <Link href={shopHref({ type: null, min: null, max: null, sort: null })}>Clear filters ↗</Link> : <span>Made for your imagination ✳</span>}</div>
      {list.length === 0 && connectedList.length === 0 ? (
        <div className="shop-empty"><h2>No products found.</h2><p>Try a different price range, type, or category.</p><Link href={shopHref({ type: null, min: null, max: null, sort: null })}>Clear filters ↗</Link></div>
      ) : (
        <div className="grid">
          {list.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
      {connectedList.length > 0 ? <section className="printine-store-section"><div className="printine-store-section__head"><div className="ey">Store products</div><h2>More to explore</h2><p>Products published from the store admin.</p></div><div className="grid">{connectedList.map((product) => <Link className="p printine-store-card" key={product.id} href={`/products/printine/${product.slug}`}><div className="pi"><span className="product-badge">{product.customizationMode === "standard" ? "Store original" : product.customizationMode.replaceAll("_", " ")}</span>{product.imageUrl || (product.sourceKind !== "manual" && !product.sourceImageHidden) ? <img src={product.imageUrl || `/api/store/printine-images/${product.id}`} alt="" /> : <span className="printine-store-placeholder" aria-hidden="true">{product.title.charAt(0)}</span>}<span className="product-arrow" aria-hidden="true">↗</span></div><div className="product-card__meta">{product.sourceKind === "manual" ? "Canvas & Co." : "Printine"} <span>{product.variants.filter((variant) => variant.status === "active").length} SKU{product.variants.filter((variant) => variant.status === "active").length === 1 ? "" : "s"}</span></div><h3>{product.title}</h3><div className="product-card__price">From ${(Math.min(...product.variants.filter((variant) => variant.status === "active" && variant.priceCents !== null).map((variant) => variant.priceCents!)) / 100).toFixed(2)}</div></Link>)}</div></section> : null}
      <div style={{ height: 60 }} />
    </div>
  );
}
