import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { PRODUCTS } from "@/lib/catalog";
import { adminFromRequest } from "@/lib/server/auth";
import { validProductIds } from "@/lib/server/catalog";
import { listProducts } from "@/lib/server/products";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  const q = body.q === undefined ? "" : body.q;
  const page = body.page === undefined ? 1 : body.page;
  const pageSize = body.pageSize === undefined ? 8 : body.pageSize;
  const selectedIds = body.selectedIds === undefined ? [] : body.selectedIds;
  const selectedOnly = body.selectedOnly === true;
  if (typeof q !== "string" || q.length > 100 || !Number.isInteger(page) || Number(page) < 1 || Number(page) > 100000 || !Number.isInteger(pageSize) || Number(pageSize) < 1 || Number(pageSize) > 50 || !validProductIds(selectedIds)) return error("Invalid product search.");
  const term = q.trim().toLowerCase();
  const selected = new Set(selectedIds);
  const candidates = [...listProducts().map((product) => ({ id: product.id, title: product.title, category: product.sourceKind, fromPrice: Math.min(...product.variants.map((variant) => variant.priceCents ?? Infinity)) / 100, slug: product.slug, collection: "", imageUrl: product.imageUrl || (product.sourceKind === "manual" || product.sourceImageHidden ? null : `/api/admin/printine/images/${product.sourceKind}/${encodeURIComponent(product.sourceId!)}`), status: product.status })), ...PRODUCTS.map((product) => ({ id: product.id, title: product.title, category: product.category, fromPrice: product.fromPrice, slug: product.slug, collection: product.collection, imageUrl: null, status: "demo" }))];
  const matches = candidates.filter((product) => (!selectedOnly || selected.has(product.id)) &&
    (!term || [product.title, product.slug, product.id, product.category, product.collection].some((value) => value.toLowerCase().includes(term))));
  const offset = (Number(page) - 1) * Number(pageSize);
  return json({ items: matches.slice(offset, offset + Number(pageSize)).map((product) => ({ id: product.id, title: product.title, category: product.category, fromPrice: Number.isFinite(product.fromPrice) ? product.fromPrice : null, imageUrl: product.imageUrl, status: product.status, selected: selected.has(product.id) })), total: matches.length, page, pageSize });
}

export const POST = adminRoute(handlePOST);
