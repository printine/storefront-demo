import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { categoryInput } from "@/lib/server/catalog-input";
import { listCategories, newCatalogId, replaceProductLinks, withTransaction } from "@/lib/server/catalog";
import { imageExists, retainImage } from "@/lib/server/catalog-image";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json({ categories: listCategories() });
}

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  const input = body && categoryInput(body);
  if (!input) return error("Invalid category details.");
  const db = getDb();
  if (!imageExists(db, input.imageId)) return error("Image not found.");
  if (input.parentId && !db.prepare("SELECT 1 FROM catalog_categories WHERE id = ?").get(input.parentId)) return error("Parent category not found.");
  if (db.prepare("SELECT 1 FROM catalog_categories WHERE slug = ?").get(input.slug)) return error("That slug is already in use.", 409);
  const id = newCatalogId("cat");
  const now = Math.floor(Date.now() / 1000);
  const sortOrder = (db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM catalog_categories").get() as { next: number }).next;
  withTransaction(db, () => {
    db.prepare("INSERT INTO catalog_categories (id, name, slug, image_id, parent_id, status, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.name, input.slug, input.imageId, input.parentId, input.status, sortOrder, now, now);
    retainImage(db, input.imageId);
    replaceProductLinks(db, "category", id, input.productIds);
  });
  return json({ category: listCategories(db).find((item) => item.id === id) }, 201);
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
