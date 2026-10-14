import type { CustomizationOwner } from "./customization-drafts";
import { previewBytesForDraftRevision } from "./customization-previews";
import { getDb } from "./db";
import type { StoreCartLine } from "./shipping";
import { validEasyCartSnapshot } from "./easy-cart-snapshots";

export function validCartDesigns(cart: StoreCartLine[], owners: CustomizationOwner[]): boolean {
  if (cart.some(line => line.personalizationMode === "easy_customize" && !validEasyCartSnapshot(line.designSessionId!, line.productId, line.variantId, owners))) return false;
  const fullCustom = cart.filter((line) => line.personalizationMode === "full_custom");
  if (!fullCustom.length) return true;
  const draft = getDb().prepare(`SELECT d.owner_kind, d.owner_id, d.revision, d.model_id, d.model_version,
      d.app_id, d.environment, p.source_id, p.source_version, p.source_app_id, p.source_environment
    FROM customization_drafts d JOIN store_products p ON p.id=d.product_id
    WHERE d.id=? AND d.product_id=? AND d.variant_id=? AND p.source_kind='model' AND p.status='published'`);
  return fullCustom.every((line) => {
    const row = draft.get(line.designSessionId!, line.productId, line.variantId) as {
      owner_kind: "customer" | "guest"; owner_id: string; revision: number;
      model_id: string; model_version: number; app_id: string; environment: string;
      source_id: string; source_version: number; source_app_id: string; source_environment: string;
    } | undefined;
    return Boolean(row && owners.some((owner) => owner.kind === row.owner_kind && owner.id === row.owner_id) &&
      row.revision === Number(line.designReference) && row.model_id === row.source_id &&
      Number.isSafeInteger(row.model_version) && row.model_version > 0 && row.model_version <= row.source_version && row.app_id === row.source_app_id &&
      row.environment === row.source_environment && previewBytesForDraftRevision(line.designSessionId!, row.revision));
  });
}
