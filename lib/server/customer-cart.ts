import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { CartItem } from "@/lib/types";
import { withTransaction } from "./catalog";
import type { CustomizationOwner } from "./customization-drafts";
import { validCartDesigns } from "./cart-design-validation";
import { getDb } from "./db";
import { parseCart, type StoreCartLine } from "./shipping";

type Row = {
  id: string; product_id: string; variant_id: string; quantity: number;
  design_session_id: string | null; design_reference: string | null;
  specification_title?: string | null;
};
type Action = "add" | "set" | "remove" | "clear" | "merge";
type Mutation = { action: Action; mutationId: string; line?: unknown; lines?: unknown; itemId?: unknown; quantity?: unknown; incrementExisting?: unknown };

export class CustomerCartError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function rows(customerId: string, db: DatabaseSync): Row[] {
  return db.prepare(`SELECT c.id, c.product_id, c.variant_id, c.quantity, c.design_session_id, c.design_reference, e.specification_title
    FROM customer_cart_items c LEFT JOIN easy_customization_snapshots e ON e.id=c.design_session_id
      AND e.owner_kind='customer' AND e.owner_id=c.customer_id
    WHERE c.customer_id=? ORDER BY c.created_at, c.id`).all(customerId) as Row[];
}

function toItem(row: Row): CartItem {
  return row.design_session_id && row.design_reference
    ? { id: row.id, productId: row.product_id, variantId: row.variant_id, quantity: row.quantity,
      personalizationMode: row.design_session_id.startsWith("ec_") ? "easy_customize" : "full_custom", designSessionId: row.design_session_id, designReference: row.design_reference,
      ...(row.specification_title ? { specificationTitle: row.specification_title } : {}),
      previewUrl: row.design_session_id.startsWith("ec_") ? `/api/store/easy-customizations/${encodeURIComponent(row.design_session_id)}/preview`
        : `/api/store/customizations/${encodeURIComponent(row.design_session_id)}/preview?revision=${encodeURIComponent(row.design_reference)}` }
    : { id: row.id, productId: row.product_id, variantId: row.variant_id, quantity: row.quantity };
}

export function customerCart(customerId: string, db = getDb()): CartItem[] {
  return rows(customerId, db).map(toItem);
}

function validatedLines(value: unknown, owners: CustomizationOwner[], db: DatabaseSync): StoreCartLine[] {
  const parsed = parseCart(value, db, true);
  if (!parsed || !validCartDesigns(parsed, owners)) throw new CustomerCartError("A product or saved design in your bag is unavailable. Review your bag and try again.", 409);
  return parsed;
}

function addLine(customerId: string, line: StoreCartLine, incrementExisting: boolean, db: DatabaseSync) {
  const key = line.designSessionId ? `d:${line.designSessionId}` : `m:${line.variantId}`;
  const existing = db.prepare("SELECT id, quantity FROM customer_cart_items WHERE customer_id=? AND line_key=?")
    .get(customerId, key) as { id: string; quantity: number } | undefined;
  const timestamp = Math.floor(Date.now() / 1000);
  if (existing) {
    const quantity = line.designSessionId && !incrementExisting ? existing.quantity : Math.min(99, existing.quantity + line.quantity);
    db.prepare("UPDATE customer_cart_items SET quantity=?, design_reference=?, updated_at=? WHERE id=?")
      .run(quantity, line.designReference ?? null, timestamp, existing.id);
  } else {
    const count = (db.prepare("SELECT COUNT(*) AS count FROM customer_cart_items WHERE customer_id=?").get(customerId) as { count: number }).count;
    if (count >= 50) throw new CustomerCartError("Your bag can hold up to 50 different items.", 409);
    db.prepare(`INSERT INTO customer_cart_items
      (id, customer_id, line_key, product_id, variant_id, quantity, design_session_id, design_reference, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(`li_${randomUUID()}`, customerId, key, line.productId, line.variantId, line.quantity,
        line.designSessionId ?? null, line.designReference ?? null, timestamp, timestamp);
  }
}

function claimGuestDesigns(customerId: string, owners: CustomizationOwner[], db: DatabaseSync) {
  for (const owner of owners.filter((item) => item.kind === "guest")) {
    db.prepare("UPDATE easy_customization_snapshots SET owner_kind='customer', owner_id=? WHERE owner_kind='guest' AND owner_id=?")
      .run(customerId, owner.id);
    db.prepare("UPDATE customization_drafts SET owner_kind='customer', owner_id=? WHERE owner_kind='guest' AND owner_id=?")
      .run(customerId, owner.id);
    db.prepare("UPDATE customization_previews SET owner_kind='customer', owner_id=? WHERE owner_kind='guest' AND owner_id=?")
      .run(customerId, owner.id);
    db.prepare("UPDATE customization_images SET owner_kind='customer', owner_id=? WHERE owner_kind='guest' AND owner_id=?")
      .run(customerId, owner.id);
  }
}

export function mutateCustomerCart(customerId: string, input: Mutation, owners: CustomizationOwner[], db = getDb()): CartItem[] {
  if (!/^cm_[a-f0-9-]{36}$/.test(input.mutationId)) throw new CustomerCartError("Invalid bag request.");
  if (!["add", "set", "remove", "clear", "merge"].includes(input.action)) throw new CustomerCartError("Invalid bag action.");
  // A successful merge can transfer its guest designs to the account. Check
  // retries before validating guest ownership, or a lost response cannot be retried.
  if (db.prepare("SELECT 1 FROM customer_cart_mutations WHERE customer_id=? AND mutation_id=?")
    .get(customerId, input.mutationId)) return customerCart(customerId, db);
  const parsed = input.action === "add" ? validatedLines([input.line], owners, db)
    : input.action === "merge" && Array.isArray(input.lines) && input.lines.length ? validatedLines(input.lines, owners, db) : null;
  if (input.action === "merge" && (!Array.isArray(input.lines) || input.lines.length > 50)) throw new CustomerCartError("Invalid guest bag.");
  if ((input.action === "set" || input.action === "remove") && (typeof input.itemId !== "string" || !/^li_[a-f0-9-]{36}$/.test(input.itemId))) throw new CustomerCartError("Invalid bag item.");
  if (input.action === "set" && (!Number.isInteger(input.quantity) || Number(input.quantity) < 1 || Number(input.quantity) > 99)) throw new CustomerCartError("Choose a quantity from 1 to 99.");

  return withTransaction(db, () => {
    const recorded = db.prepare("INSERT OR IGNORE INTO customer_cart_mutations (customer_id, mutation_id, created_at) VALUES (?, ?, ?)")
      .run(customerId, input.mutationId, Math.floor(Date.now() / 1000));
    if (!recorded.changes) return customerCart(customerId, db);
    if (input.action === "add") addLine(customerId, parsed![0], input.incrementExisting === true, db);
    if (input.action === "merge") {
      claimGuestDesigns(customerId, owners, db);
      for (const line of parsed ?? []) addLine(customerId, line, true, db);
    }
    if (input.action === "set") db.prepare("UPDATE customer_cart_items SET quantity=?, updated_at=? WHERE customer_id=? AND id=?")
      .run(input.quantity as number, Math.floor(Date.now() / 1000), customerId, input.itemId as string);
    if (input.action === "remove") db.prepare("DELETE FROM customer_cart_items WHERE customer_id=? AND id=?").run(customerId, input.itemId as string);
    if (input.action === "clear") db.prepare("DELETE FROM customer_cart_items WHERE customer_id=?").run(customerId);
    return customerCart(customerId, db);
  });
}
