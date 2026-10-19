"use client";

import { useMemo, useState, type FormEvent, type ComponentProps } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { StorefrontProductCard } from "@/components/StorefrontProductCard";
import type { Category, Collection } from "@/lib/server/catalog";
import { filterStorefrontProducts, type StorefrontProduct } from "@/lib/storefront-products";

function navigateFilters(href: string) {
  window.history.pushState(null, "", href);
}

// Keep real links for new tabs and direct visits, but filter the already loaded catalog locally.
function FilterLink({ onClick, ...props }: ComponentProps<typeof Link>) {
  return <Link {...props} prefetch={false} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateFilters(event.currentTarget.href);
  }} />;
}

const TYPES: { label: string; value: StorefrontProduct["customizationMode"] | "all" }[] = [
  { label: "All types", value: "all" },
  { label: "Easy Customize", value: "easy_customize" },
  { label: "Full Custom", value: "full_custom" },
  { label: "Ready to buy", value: "ready_to_buy" },
  { label: "Regular product", value: "standard" },
];

const SORTS = [
  { label: "Featured", value: "featured" },
  { label: "Price: low to high", value: "price-asc" },
  { label: "Price: high to low", value: "price-desc" },
  { label: "Newest", value: "newest" },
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

export function ShopClient({ categories, collections, products }: { categories: Category[]; collections: Collection[]; products: StorefrontProduct[] }) {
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
    navigateFilters(shopHref({ min: min || null, max: max || null }));
  }

  function selectPrice(min: string | null, max: string | null) {
    setPriceError("");
    setOpenFilter(null);
    navigateFilters(shopHref({ min, max }));
  }

  const list = useMemo(() => filterStorefrontProducts(products, categories, collections, { category, collection, type, minPrice, maxPrice, sort }), [category, collection, categories, collections, products, type, minPrice, maxPrice, sort]);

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
          <FilterLink key={f.slug} href={shopHref({ category: f.slug === "All" ? null : f.slug })} className={category === f.slug || category === f.name ? "on" : ""} aria-current={category === f.slug || category === f.name ? "page" : undefined}>{f.imageUrl ? <Image src={f.imageUrl} alt="" width={22} height={22} unoptimized /> : null}{f.name}</FilterLink>
        ))}
      </nav>
      {collections.length > 0 ? <nav className="collection-filters" aria-label="Product collections"><span>Collections</span><FilterLink href={shopHref({ collection: null })} className={!collection ? "on" : ""}>All</FilterLink>{collections.map((item) => <FilterLink key={item.id} href={shopHref({ collection: item.slug })} className={collection === item.slug || collection === item.name ? "on" : ""}>{item.imageUrl ? <Image src={item.imageUrl} alt="" width={24} height={24} unoptimized /> : null}{item.name}</FilterLink>)}</nav> : null}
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
            {TYPES.map((item) => <button type="button" key={item.value} className={`filter-option${type === item.value ? " is-selected" : ""}`} aria-pressed={type === item.value} onClick={() => { setOpenFilter(null); navigateFilters(shopHref({ type: item.value === "all" ? null : item.value })); }}><span className="filter-radio" aria-hidden="true" />{item.label}</button>)}
          </div>}
        </div>
        <div className="filter-popover filter-popover--sort">
          <button type="button" className={`filter-pill${sort !== "featured" ? " is-active" : ""}`} aria-expanded={openFilter === "sort"} aria-controls="sort-filter-menu" onClick={() => setOpenFilter(openFilter === "sort" ? null : "sort")}>{sort === "featured" ? "Sort: Featured" : SORTS.find((item) => item.value === sort)?.label} <span className="filter-chevron" aria-hidden="true" /></button>
          {openFilter === "sort" && <div className="filter-menu filter-menu--sort" id="sort-filter-menu">
            <strong className="filter-menu__title">Sort by</strong>
            {SORTS.map((item) => <button type="button" key={item.value} className={`filter-option${sort === item.value ? " is-selected" : ""}`} aria-pressed={sort === item.value} onClick={() => { setOpenFilter(null); navigateFilters(shopHref({ sort: item.value === "featured" ? null : item.value })); }}><span className="filter-radio" aria-hidden="true" />{item.label}</button>)}
          </div>}
        </div>
      </div>
      <div className="shop-results"><span>{list.length} {list.length === 1 ? "product" : "products"}</span>{hasRefinements ? <FilterLink href={shopHref({ type: null, min: null, max: null, sort: null })}>Clear filters ↗</FilterLink> : <span>Made for your imagination ✳</span>}</div>
      {list.length === 0 ? (
        <div className="shop-empty"><h2>{products.length ? "No products found." : "New products are on the way."}</h2><p>{products.length ? "Try a different price range, type, category, or collection." : "Check back soon to see what you can make yours."}</p>{products.length ? <Link href="/shop">View all products ↗</Link> : null}</div>
      ) : (
        <div className="grid">
          {list.map((p) => (
            <StorefrontProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
      <div style={{ height: 60 }} />
    </div>
  );
}
