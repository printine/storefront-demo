import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { collectionInput } from "@/lib/server/catalog-input";
import { listCollections, replaceProductLinks, withTransaction } from "@/lib/server/catalog";
import { deleteUnusedImage, imageExists, retainImage } from "@/lib/server/catalog-image";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

async function handleGET(request: NextRequest, context: RouteContext<"/api/admin/collections/[id]">) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const { id } = await context.params;
  const collection = listCollections().find((item) => item.id === id);
  return collection ? json({ collection }) : error("Collection not found.", 404);
}

async function handlePATCH(request: NextRequest, context: RouteContext<"/api/admin/collections/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const { id } = await context.params;
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  const db = getDb();
  const existing = listCollections(db).find((item) => item.id === id);
  if (!existing) return error("Collection not found.", 404);
  const input = collectionInput(body, existing);
  if (!input) return error("Invalid collection details.");
  if (!imageExists(db, input.imageId)) return error("Image not found.");
  if (db.prepare("SELECT 1 FROM catalog_collections WHERE slug = ? AND id <> ?").get(input.slug, id)) return error("That slug is already in use.", 409);
  withTransaction(db, () => {
    db.prepare("UPDATE catalog_collections SET name = ?, slug = ?, image_id = ?, description = ?, status = ?, updated_at = ? WHERE id = ?")
      .run(input.name, input.slug, input.imageId, input.description, input.status, Math.floor(Date.now() / 1000), id);
    retainImage(db, input.imageId);
    replaceProductLinks(db, "collection", id, input.productIds);
    if (existing.imageId !== input.imageId) deleteUnusedImage(db, existing.imageId);
  });
  return json({ collection: listCollections(db).find((item) => item.id === id) });
}

async function handleDELETE(request: NextRequest, context: RouteContext<"/api/admin/collections/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const { id } = await context.params;
  const body = await bodyObject(request);
  if (!body || typeof body.confirmName !== "string") return error("Type the collection name to confirm deletion.");
  const db = getDb();
  const existing = db.prepare("SELECT name, image_id FROM catalog_collections WHERE id = ?").get(id) as { name: string; image_id: string | null } | undefined;
  if (!existing) return error("Collection not found.", 404);
  if (body.confirmName !== existing.name) return error("Collection name does not match.", 409);
  withTransaction(db, () => {
    db.prepare("DELETE FROM catalog_collections WHERE id = ?").run(id);
    deleteUnusedImage(db, existing.image_id);
  });
  return json({ ok: true });
}

export const GET = adminRoute(handleGET);
export const PATCH = adminRoute(handlePATCH);
export const DELETE = adminRoute(handleDELETE);
