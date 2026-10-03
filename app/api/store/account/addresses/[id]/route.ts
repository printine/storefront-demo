import type { NextRequest } from "next/server";
import { customerFromRequest } from "@/lib/server/auth";
import { ADDRESS_COLUMNS, parseAddress, publicAddress, type AddressRow } from "@/lib/server/addresses";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: RouteContext<"/api/store/account/addresses/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const { id } = await context.params;
  const db = getDb();
  const existing = db.prepare(`SELECT ${ADDRESS_COLUMNS} FROM customer_addresses WHERE id = ? AND customer_id = ?`).get(id, customer.id) as AddressRow | undefined;
  if (!existing) return error("Address not found.", 404);
  const body = await bodyObject(request);
  if (!body || (body.isDefault !== undefined && typeof body.isDefault !== "boolean")) return error("Invalid address details.");
  const address = parseAddress({ ...publicAddress(existing), ...body });
  if (!address) return error("Complete the required address fields with valid lengths.");
  const timestamp = Math.floor(Date.now() / 1000);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (body.isDefault === true) db.prepare("UPDATE customer_addresses SET is_default = 0, updated_at = ? WHERE customer_id = ?").run(timestamp, customer.id);
    db.prepare(`UPDATE customer_addresses SET first_name = ?, last_name = ?, phone = ?, country = ?, address1 = ?, address2 = ?, city = ?, state = ?, postal = ?, is_default = ?, updated_at = ? WHERE id = ? AND customer_id = ?`)
      .run(address.firstName, address.lastName, address.phone, address.country, address.address1, address.address2, address.city, address.state, address.postal, body.isDefault === true || existing.is_default === 1 ? 1 : 0, timestamp, id, customer.id);
    db.exec("COMMIT");
  } catch (cause) { db.exec("ROLLBACK"); throw cause; }
  const row = db.prepare(`SELECT ${ADDRESS_COLUMNS} FROM customer_addresses WHERE id = ? AND customer_id = ?`).get(id, customer.id) as AddressRow;
  return json({ address: publicAddress(row) });
}

export async function DELETE(request: NextRequest, context: RouteContext<"/api/store/account/addresses/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const { id } = await context.params;
  const db = getDb();
  const existing = db.prepare("SELECT is_default FROM customer_addresses WHERE id = ? AND customer_id = ?").get(id, customer.id) as { is_default: number } | undefined;
  if (!existing) return error("Address not found.", 404);
  const timestamp = Math.floor(Date.now() / 1000);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM customer_addresses WHERE id = ? AND customer_id = ?").run(id, customer.id);
    if (existing.is_default === 1) {
      const replacement = db.prepare("SELECT id FROM customer_addresses WHERE customer_id = ? ORDER BY created_at DESC LIMIT 1").get(customer.id) as { id: string } | undefined;
      if (replacement) db.prepare("UPDATE customer_addresses SET is_default = 1, updated_at = ? WHERE id = ? AND customer_id = ?").run(timestamp, replacement.id, customer.id);
    }
    db.exec("COMMIT");
  } catch (cause) { db.exec("ROLLBACK"); throw cause; }
  return json({ ok: true });
}
