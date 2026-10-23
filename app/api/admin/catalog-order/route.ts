import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { withTransaction } from "@/lib/server/catalog";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

type OrderedRow = { id: string };

function validIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 5000 && new Set(value).size === value.length &&
    value.every((id) => typeof id === "string" && id.length > 0 && id.length <= 120);
}

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (!body || (body.kind !== "categories" && body.kind !== "collections") ||
      !validIds(body.ids) || !validIds(body.previousIds)) return error("Invalid order.");

  const ids = body.ids;
  const previousIds = body.previousIds;
  const table = body.kind === "categories" ? "catalog_categories" : "catalog_collections";
  const db = getDb();
  const saved = withTransaction(db, () => {
    const current = (db.prepare(`SELECT id FROM ${table} ORDER BY sort_order, name`).all() as OrderedRow[]).map((row) => row.id);
    const currentSet = new Set(current);
    if (current.length !== ids.length || current.length !== previousIds.length ||
        current.some((id, index) => id !== previousIds[index]) ||
        ids.some((id) => !currentSet.has(id))) return false;
    const update = db.prepare(`UPDATE ${table} SET sort_order = ?, updated_at = ? WHERE id = ?`);
    const now = Math.floor(Date.now() / 1000);
    ids.forEach((id, index) => update.run(index, now, id));
    return true;
  });
  if (!saved) return error("The list changed. Refresh and try again.", 409);
  return json({ ids });
}

export const POST = adminRoute(handlePOST);
