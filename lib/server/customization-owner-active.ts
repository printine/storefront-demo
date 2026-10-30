import { getDb } from "./db";
import type { CustomizationOwner } from "./customization-drafts";

/** Recheck after async uploads/context fetches: deletion may have committed meanwhile. */
export function customizationOwnerActive(owner: CustomizationOwner): boolean {
  return owner.kind === "guest" || Boolean(getDb().prepare("SELECT 1 FROM customers WHERE id=? AND status='active'").get(owner.id));
}
