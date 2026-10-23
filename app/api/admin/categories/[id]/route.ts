import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { categoryInput } from "@/lib/server/catalog-input";
import { hasParentCycle, listCategories, replaceProductLinks, withTransaction } from "@/lib/server/catalog";
import { deleteUnusedImage, imageExists, retainImage } from "@/lib/server/catalog-image";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

async function handleGET(request: NextRequest, context: RouteContext<"/api/admin/categories/[id]">) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const { id } = await context.params;
  const category = listCategories().find((item) => item.id === id);
  return category ? json({ category }) : error("Category not found.", 404);
}

async function handlePATCH(request: NextRequest, context: RouteContext<"/api/admin/categories/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const { id } = await context.params;
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  const db = getDb();
  const categories = listCategories(db);
  const existing = categories.find((item) => item.id === id);
  if (!existing) return error("Category not found.", 404);
  const input = categoryInput(body, existing);
  if (!input) return error("Invalid category details.");
  if (!imageExists(db, input.imageId)) return error("Image not found.");
  if (input.parentId && !categories.some((item) => item.id === input.parentId)) return error("Parent category not found.");
  if (hasParentCycle(categories, id, input.parentId)) return error("A category cannot be its own parent or descendant.");
  if (db.prepare("SELECT 1 FROM catalog_categories WHERE slug = ? AND id <> ?").get(input.slug, id)) return error("That slug is already in use.", 409);
  withTransaction(db, () => {
    db.prepare("UPDATE catalog_categories SET name = ?, slug = ?, image_id = ?, parent_id = ?, status = ?, updated_at = ? WHERE id = ?")
      .run(input.name, input.slug, input.imageId, input.parentId, input.status, Math.floor(Date.now() / 1000), id);
    retainImage(db, input.imageId);
    replaceProductLinks(db, "category", id, input.productIds);
    if (existing.imageId !== input.imageId) deleteUnusedImage(db, existing.imageId);
  });
  return json({ category: listCategories(db).find((item) => item.id === id) });
}

async function handleDELETE(request: NextRequest, context: RouteContext<"/api/admin/categories/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const { id } = await context.params;
  const body = await bodyObject(request);
  if (!body || typeof body.confirmName !== "string") return error("Type the category name to confirm deletion.");
  const db = getDb();
  const existing = db.prepare("SELECT name, image_id FROM catalog_categories WHERE id = ?").get(id) as { name: string; image_id: string | null } | undefined;
  if (!existing) return error("Category not found.", 404);
  if (body.confirmName !== existing.name) return error("Category name does not match.", 409);
  if (db.prepare("SELECT 1 FROM catalog_categories WHERE parent_id = ?").get(id)) return error("Move or delete its child categories first.", 409);
  withTransaction(db, () => {
    db.prepare("DELETE FROM catalog_categories WHERE id = ?").run(id);
    deleteUnusedImage(db, existing.image_id);
  });
  return json({ ok: true });
}

export const GET = adminRoute(handleGET);
export const PATCH = adminRoute(handlePATCH);
export const DELETE = adminRoute(handleDELETE);
