import { databaseTransaction } from "../../../../../lib/server/database-transaction";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { customerFromRequest } from "@/lib/server/auth";
import { ADDRESS_COLUMNS, parseAddress, publicAddress, type AddressRow } from "@/lib/server/addresses";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET(request: NextRequest) {
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const rows = getDb().prepare(`SELECT ${ADDRESS_COLUMNS} FROM customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, created_at DESC`)
    .all(customer.id) as AddressRow[];
  return json({ addresses: rows.map(publicAddress) });
}

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  const address = parseAddress(body);
  if (!address || (body?.isDefault !== undefined && typeof body.isDefault !== "boolean")) return error("Complete the required address fields with valid lengths.");
  const db = getDb();
  const count = db.prepare("SELECT COUNT(*) AS count FROM customer_addresses WHERE customer_id = ?").get(customer.id) as { count: number };
  if (count.count >= 20) return error("You can save up to 20 addresses.", 409);
  const id = randomUUID();
  const timestamp = Math.floor(Date.now() / 1000);
  const makeDefault = count.count === 0 || body?.isDefault === true;
  databaseTransaction(db, () => {
    if (makeDefault) db.prepare("UPDATE customer_addresses SET is_default = 0, updated_at = ? WHERE customer_id = ?").run(timestamp, customer.id);
    db.prepare(`INSERT INTO customer_addresses (id, customer_id, first_name, last_name, phone, country, address1, address2, city, state, postal, is_default, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, customer.id, address.firstName, address.lastName, address.phone, address.country, address.address1, address.address2, address.city, address.state, address.postal, makeDefault ? 1 : 0, timestamp, timestamp);
  });
  const row = db.prepare(`SELECT ${ADDRESS_COLUMNS} FROM customer_addresses WHERE id = ? AND customer_id = ?`).get(id, customer.id) as AddressRow;
  return json({ address: publicAddress(row) }, 201);
}
