import test from "node:test";
import assert from "node:assert/strict";
import { filterStorefrontProducts, storefrontProduct } from "../lib/storefront-products.ts";

const category = (id, parentId = null) => ({ id, parentId, slug: id, name: id });
const collection = (id) => ({ id, slug: id, name: id });
const product = (id, fields = {}) => ({
  id, slug: id, title: id, sourceKind: "manual", customizationMode: "standard", imageUrl: null,
  priceCents: 2000, activeVariantCount: 1, categoryIds: [], collectionIds: [], updatedAt: 1, ...fields,
});
const filters = { category: "All", collection: null, type: "all", minPrice: null, maxPrice: null, sort: "featured" };

test("parent categories include child assignments while collections intersect", () => {
  const products = [
    product("tee", { categoryIds: ["shirts"], collectionIds: ["gifts"] }),
    product("mug", { categoryIds: ["mugs"], collectionIds: ["gifts"] }),
  ];
  const categories = [category("apparel"), category("shirts", "apparel"), category("mugs")];
  assert.deepEqual(filterStorefrontProducts(products, categories, [collection("gifts")], { ...filters, category: "apparel", collection: "gifts" }).map((item) => item.id), ["tee"]);
  assert.deepEqual(filterStorefrontProducts(products, categories, [collection("gifts")], { ...filters, category: "apparel", collection: "missing" }), []);
});

test("filters use the store price and mode and sort actual product data", () => {
  const products = [product("older", { priceCents: 2500, updatedAt: 1 }), product("newer", { priceCents: 1900, updatedAt: 2, customizationMode: "full_custom" })];
  assert.deepEqual(filterStorefrontProducts(products, [], [], { ...filters, minPrice: 20, sort: "price-desc" }).map((item) => item.id), ["older"]);
  assert.deepEqual(filterStorefrontProducts(products, [], [], { ...filters, type: "full_custom", sort: "newest" }).map((item) => item.id), ["newer"]);
});

test("a product without a priced active variant cannot become a storefront card", () => {
  const source = { id: "p1", slug: "p1", title: "Test", sourceKind: "model", customizationMode: "full_custom", imageUrls: [], sourceImageHidden: false, categoryIds: [], collectionIds: [], updatedAt: 1, status: "published" };
  assert.equal(storefrontProduct({ ...source, status: "draft", variants: [{ status: "active", priceCents: 2000 }] }), null);
  assert.equal(storefrontProduct({ ...source, variants: [{ status: "draft", priceCents: 2000 }] }), null);
  assert.equal(storefrontProduct({ ...source, variants: [{ status: "active", priceCents: null }] }), null);
  assert.equal(storefrontProduct({ ...source, variants: [{ status: "active", priceCents: 2000 }, { status: "active", priceCents: null }] }), null);
  assert.equal(storefrontProduct({ ...source, variants: [{ status: "active", priceCents: 2000 }] }).imageUrl, "/api/store/printine-images/p1");
});
