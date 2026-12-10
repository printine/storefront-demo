import { archiveVerifiedEasyCheckoutDesign } from "./checkout-design-assets";
import type { PreparedEasyOrderDesign } from "./easy-order-designs";
import type { CustomizationOwner } from "./customization-drafts";
import { getDb } from "./db";
import { connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { parseCart, parseDestination, validateShippingQuote } from "./shipping";

export type PreparedReadyOrderDesign = {
  preparationId: string; productId: string; variantId: string; sourceVariantId: string;
  modelId: string; modelVersion: number; workId: string; revision: number;
  appId: string; environment: string;
};

export const printineCheckoutReference = (idempotencyKey: string) => `checkout-${idempotencyKey}`;

function verifyDesignedCheckout(body: Record<string, unknown>, cart: NonNullable<ReturnType<typeof parseCart>>) {
  const db = getDb();
  const address = body.address as Record<string, unknown> | undefined;
  const destination = parseDestination({ countryCode: address?.country, state: address?.state, postal: address?.postal });
  if (!destination || typeof body.quoteId !== "string" || !validateShippingQuote(body.quoteId, cart, destination, db) ||
    typeof body.idempotencyKey !== "string" || !/^idem_[a-f0-9-]{36}$/.test(body.idempotencyKey) ||
    typeof body.accessToken !== "string" || !/^gst_[a-f0-9-]{36}$/.test(body.accessToken)) {
    throw new PrintineApiError("Check your order details and delivery method before checkout.", 409);
  }
}

export async function prepareReadyOrderDesigns(body: Record<string, unknown>) {
  const db = getDb();
  const cart = parseCart(body.cart, db);
  const prepared = new Map<number, PreparedReadyOrderDesign>();
  if (!cart) return prepared;
  const mapping = db.prepare(`SELECT p.source_id,p.source_version,p.source_model_id,p.source_app_id,p.source_environment,v.source_variant_id
    FROM store_products p JOIN store_product_variants v ON p.id=v.product_id
    WHERE p.id=? AND v.id=? AND p.source_kind='design_product' AND p.customization_mode='ready_to_buy'
      AND p.status='published' AND v.status='active' AND v.price_cents IS NOT NULL`);
  type Mapping = { source_id: string; source_version: number; source_model_id: string; source_app_id: string; source_environment: string; source_variant_id: string | null };
  const lines = cart.flatMap((line, index) => {
    const source = mapping.get(line.productId, line.variantId) as Mapping | undefined;
    return source ? [{ line, index, source }] : [];
  });
  if (!lines.length) return prepared;
  verifyDesignedCheckout(body, cart);
  const connection = connectionStatus(), externalOrderId = printineCheckoutReference(String(body.idempotencyKey));
  for (const { line, source, index } of lines) {
    if (!source.source_variant_id || !source.source_version || !source.source_model_id || connection.appId !== source.source_app_id ||
      connection.environment !== source.source_environment || source.source_environment !== "development") {
      throw new PrintineApiError("This product's approved print specification is unavailable. Refresh it before ordering.", 409);
    }
    const externalItemId = String(index);
    const response = await printineRequest("/v1/orders/design-products/prepare", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ product_id: source.source_id, product_revision: source.source_version, variant_id: source.source_variant_id, quantity: line.quantity,
        external_order_id: externalOrderId, external_item_id: externalItemId }) });
    const { data } = await response.json() as { data?: Record<string, unknown> };
    if (!data || !/^pdp_[a-f0-9-]{36}$/.test(String(data.preparation_id)) || data.product_id !== source.source_id ||
      data.product_revision !== source.source_version || data.variant_id !== source.source_variant_id || data.model_id !== source.source_model_id ||
      !Number.isSafeInteger(data.model_version) || Number(data.model_version) < 1 ||
      data.quantity !== line.quantity || data.external_item_id !== externalItemId || data.external_order_id !== externalOrderId) {
      throw new PrintineApiError("Printine returned an invalid production archive receipt.", 502);
    }
    prepared.set(index, { preparationId: String(data.preparation_id), productId: line.productId, variantId: line.variantId,
      sourceVariantId: source.source_variant_id, modelId: source.source_model_id, modelVersion: Number(data.model_version),
      workId: source.source_id, revision: source.source_version, appId: source.source_app_id, environment: source.source_environment });
  }
  return prepared;
}


export async function prepareEasyOrderArchives(body: Record<string, unknown>, designs: ReadonlyMap<string, PreparedEasyOrderDesign> | undefined,
  owners: CustomizationOwner[]) {
  const prepared = new Map<number, string>();
  if (!designs?.size) return prepared;
  const cart = parseCart(body.cart);
  if (!cart) throw new PrintineApiError("Review your cart before checkout.", 409);
  verifyDesignedCheckout(body, cart);
  const externalOrderId = printineCheckoutReference(String(body.idempotencyKey));
  for (const [index, line] of cart.entries()) {
    if (line.personalizationMode !== "easy_customize") continue;
    const design = line.designSessionId ? designs.get(line.designSessionId) : undefined;
    if (!design) throw new PrintineApiError("The edited design is unavailable. Review your bag before checkout.", 409);
    const archive = await archiveVerifiedEasyCheckoutDesign(design, owners);
    const externalItemId = String(index);
    const response = await printineRequest(`/v1/orders/design-assets/${archive.design_sha256}/seal`, { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ asset_id: archive.asset_id, product_id: design.workId, product_revision: design.workRevision,
        variant_id: design.sourceVariantId, external_order_id: externalOrderId, external_item_id: externalItemId, quantity: line.quantity }) });
    const { data } = await response.json() as { data?: Record<string, unknown> };
    if (!data || !/^pdp_[a-f0-9-]{36}$/.test(String(data.preparation_id)) || data.product_id !== design.workId ||
      data.product_revision !== design.workRevision || data.model_id !== design.modelId || data.model_version !== design.modelVersion ||
      data.variant_id !== design.sourceVariantId || data.quantity !== line.quantity ||
      data.external_order_id !== externalOrderId || data.external_item_id !== externalItemId) {
      throw new PrintineApiError("Printine returned an invalid archive for the edited design.", 502);
    }
    prepared.set(index, String(data.preparation_id));
  }
  return prepared;
}
