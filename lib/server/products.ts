import { databaseTransaction } from "./database-transaction";
import { productSourceJson } from "./product-source-reads";
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ModelDisplayAttribute, ModelPresentation, ModelSizeRow } from "../model-presentation";
import { getDb } from "./db";
import { defaultImportPrice, type PricingRules } from "../pricing";
import { readPricingSettings } from "./pricing";
import { connectionStatus, PrintineApiError } from "./printine";
import { deleteUnusedImage, imageExists, imageUrl, retainImage } from "./catalog-image";
import { descriptionImageIds, sanitizeProductDescriptionHtml } from "./product-description";
import { parseMediaPreferences, type MediaPreferences } from "../product-media";

export type ProductSourceKind = "model" | "design_product" | "manual";
export type ProductMode = "full_custom" | "easy_customize" | "ready_to_buy" | "standard";
export type ProductStatus = "draft" | "published";
export type ProductOption = { name: string; values: { value: string; colorHex?: string }[] };
export type StoreVariant = { id: string; sourceVariantId: string | null; title: string; optionValues: Record<string, string>; sku: string; priceCents: number | null; compareAtCents: number | null; status: "active" | "draft"; sortOrder: number };
export type StoreProduct = { mediaPreferences?: MediaPreferences; id: string; sourceKind: ProductSourceKind; customizationMode: ProductMode; sourceId: string | null; sourceVersion: number | null; sourceModelId: string | null; sourceAppId: string | null; sourceEnvironment: string | null; title: string; description: string; descriptionHtml: string | null; imageId: string | null; imageUrl: string | null; imageIds: string[]; imageUrls: string[]; imageAltTexts?: string[]; sourceImageHidden: boolean; seoTitle: string; seoDescription: string; tags: string[]; productAttributes: ModelDisplayAttribute[] | null; options: ProductOption[]; modelPresentation: ModelPresentation | null; slug: string; status: ProductStatus; currency: "USD"; createdAt: number; updatedAt: number; variants: StoreVariant[]; categoryIds: string[]; collectionIds: string[] };

type ProductRow = { id: string; source_kind: ProductSourceKind; customization_mode: ProductMode; source_id: string | null; source_version: number | null; source_model_id: string | null; source_app_id: string | null; source_environment: string | null; title: string; description: string; description_html: string | null; image_id: string | null; source_image_hidden: number; seo_title: string; seo_description: string; tags_json: string; product_attributes_json: string | null; options_json: string; model_presentation_json: string | null; slug: string; status: ProductStatus; currency: "USD"; created_at: number; updated_at: number };
type VariantRow = { id: string; product_id: string; source_variant_id: string | null; title: string; option_values_json: string; sku: string; price_cents: number | null; compare_at_cents: number | null; status: "active" | "draft"; sort_order: number };
type RemoteModel = { id: string; name: string; description?: string; publishedVersion: number; variants?: { id: string; name?: string; optionValues?: Record<string, string>; colorHex?: string; salePrice?: number | null; saleCurrency?: string }[] };
type RemoteDesign = { id: string; modelId: string; title: string; description?: string; revision: number; mode: "easy_customize" | "ready_to_buy";
  modelVersion?: number; model?: { id: string; frozenVersion: number; variants: NonNullable<RemoteModel["variants"]> };
  orderEligibility?: { eligible: boolean; reason?: string }; salePrice?: number | null; saleCurrency?: string };

export class ProductError extends Error { constructor(message: string, public status = 400) { super(message); } }
const now = () => Math.floor(Date.now() / 1000);
const validSku = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
const validId = (value: string) => /^[a-zA-Z0-9._~:-]{1,160}$/.test(value);
const generatedSku = (prefix: string, identity: string) => `${prefix}-${createHash("sha256").update(identity).digest("hex").slice(0, 16).toUpperCase()}`;
const optionsKey = (options: Record<string, string>) => JSON.stringify(Object.entries(options).sort(([a], [b]) => a.localeCompare(b)));
const uniqueIds = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 100 && value.every((item) => typeof item === "string") && new Set(value).size === value.length;

function transaction<T>(db: DatabaseSync, work: () => T): T {
  return databaseTransaction(db, work);
}

function hydrate(rows: ProductRow[], db = getDb()): StoreProduct[] {
  if (!rows.length) return [];
  if (rows.length > 80) {
    const products: StoreProduct[] = [];
    for (let offset = 0; offset < rows.length; offset += 80) products.push(...hydrate(rows.slice(offset, offset + 80), db));
    return products;
  }
  const placeholders = rows.map(() => "?").join(",");
  const ids = rows.map(row => row.id);
  const variants = db.prepare(`SELECT * FROM store_product_variants WHERE product_id IN (${placeholders}) ORDER BY sort_order, id`).all(...ids) as VariantRow[];
  const images = db.prepare(`SELECT p.product_id, p.image_id, i.alt_text FROM store_product_images p JOIN catalog_images i ON i.id = p.image_id WHERE p.product_id IN (${placeholders}) ORDER BY p.sort_order`).all(...ids) as { product_id: string; image_id: string; alt_text: string }[];
  const categories = db.prepare(`SELECT category_id, product_id FROM catalog_category_products WHERE product_id IN (${placeholders})`).all(...ids) as { category_id: string; product_id: string }[];
  const collections = db.prepare(`SELECT collection_id, product_id FROM catalog_collection_products WHERE product_id IN (${placeholders})`).all(...ids) as { collection_id: string; product_id: string }[];
  const variantMap = new Map<string, StoreVariant[]>();
  const mediaRows = db.prepare(`SELECT product_id,settings_json FROM store_product_media_preferences WHERE product_id IN (${placeholders})`).all(...ids) as { product_id: string; settings_json: string }[];
  const mediaMap = new Map(mediaRows.map((row) => [row.product_id, parseMediaPreferences(JSON.parse(row.settings_json))]));
  const imageMap = new Map<string, string[]>();
  const altMap = new Map<string, string[]>();
  const categoryMap = new Map<string, string[]>();
  const collectionMap = new Map<string, string[]>();
  for (const variant of variants) variantMap.set(variant.product_id, [...(variantMap.get(variant.product_id) ?? []), { id: variant.id, sourceVariantId: variant.source_variant_id, title: variant.title, optionValues: JSON.parse(variant.option_values_json) as Record<string, string>, sku: variant.sku, priceCents: variant.price_cents, compareAtCents: variant.compare_at_cents, status: variant.status, sortOrder: variant.sort_order }]);
  for (const item of images) imageMap.set(item.product_id, [...(imageMap.get(item.product_id) ?? []), item.image_id]);
  for (const item of images) altMap.set(item.product_id, [...(altMap.get(item.product_id) ?? []), item.alt_text]);
  for (const item of categories) categoryMap.set(item.product_id, [...(categoryMap.get(item.product_id) ?? []), item.category_id]);
  for (const item of collections) collectionMap.set(item.product_id, [...(collectionMap.get(item.product_id) ?? []), item.collection_id]);
  return rows.map((row) => ({
    id: row.id, sourceKind: row.source_kind, customizationMode: row.customization_mode, sourceId: row.source_id, sourceVersion: row.source_version, sourceModelId: row.source_model_id, sourceAppId: row.source_app_id, sourceEnvironment: row.source_environment,
    title: row.title, description: row.description, descriptionHtml: row.description_html, imageId: row.image_id, imageUrl: imageUrl(row.image_id), imageIds: imageMap.get(row.id) ?? [], imageUrls: (imageMap.get(row.id) ?? []).map((id) => imageUrl(id)!), sourceImageHidden: row.source_image_hidden === 1, seoTitle: row.seo_title, seoDescription: row.seo_description, tags: JSON.parse(row.tags_json) as string[], productAttributes: row.product_attributes_json ? JSON.parse(row.product_attributes_json) as ModelDisplayAttribute[] : null, options: JSON.parse(row.options_json) as ProductOption[], modelPresentation: row.model_presentation_json ? JSON.parse(row.model_presentation_json) as ModelPresentation : null, slug: row.slug, status: row.status, currency: row.currency, createdAt: row.created_at, updatedAt: row.updated_at,
    variants: variantMap.get(row.id) ?? [],
    imageAltTexts: altMap.get(row.id) ?? [],
    mediaPreferences: mediaMap.get(row.id) ?? { order: [], hidden: [] },
    categoryIds: categoryMap.get(row.id) ?? [],
    collectionIds: collectionMap.get(row.id) ?? [],
  }));
}

export function listProducts(): StoreProduct[] {
  return hydrate(getDb().prepare("SELECT * FROM store_products ORDER BY updated_at DESC").all() as ProductRow[]);
}

/** Read only the requested products, batching bindings for the SQLite adapter. */
export function getProductsByIds(productIds: readonly string[]): StoreProduct[] {
  const ids = [...new Set(productIds)];
  const db = getDb(), products: StoreProduct[] = [];
  for (let offset = 0; offset < ids.length; offset += 80) {
    const batch = ids.slice(offset, offset + 80);
    products.push(...hydrate(db.prepare(`SELECT * FROM store_products WHERE id IN (${batch.map(() => "?").join(",")})`)
      .all(...batch) as ProductRow[], db));
  }
  return products;
}

export function getProduct(id: string): StoreProduct | null {
  const row = getDb().prepare("SELECT * FROM store_products WHERE id = ?").get(id) as ProductRow | undefined;
  return row ? hydrate([row])[0] : null;
}

function currentConnection() {
  const connection = connectionStatus();
  if (!connection.connected || !connection.appId || !connection.environment) throw new ProductError("Connect a Printine App key in Settings first.", 409);
  return { appId: connection.appId, environment: connection.environment };
}

async function remoteModel(id: string): Promise<RemoteModel> {
  if (!validId(id)) throw new ProductError("Invalid Model ID.");
  const item = await productSourceJson<RemoteModel>(`/v1/models/${encodeURIComponent(id)}`);
  if (item.id !== id || !item.name || !Number.isInteger(item.publishedVersion) || !Array.isArray(item.variants)) throw new ProductError("Printine returned incomplete Model details.", 502);
  if (item.variants.some((variant) => !variant.id || !validId(variant.id)) || new Set(item.variants.map((variant) => variant.id)).size !== item.variants.length) throw new ProductError("Printine returned invalid Model variants.", 502);
  return item;
}

/** Current catalog existence controls new sales; its latest version does not invalidate a published snapshot. */
export async function pinnedModel(product: StoreProduct): Promise<RemoteModel> {
  if (!product.sourceId || !product.sourceVersion) throw new ProductError("This product has no published Model binding.", 409);
  const current = await remoteModel(product.sourceId);
  if (current.publishedVersion === product.sourceVersion) return current;
  const snapshot = await modelVersionSnapshot(product.sourceId, product.sourceVersion);
  return { ...snapshot, name: typeof snapshot.name === "string" ? snapshot.name : product.title,
    publishedVersion: product.sourceVersion } as RemoteModel;
}

export type ModelVersionSnapshot = { id: string; version: number; name?: string; variants: NonNullable<RemoteModel["variants"]>;
  placements: Record<string, unknown>[]; views: Record<string, unknown>[]; [key: string]: unknown };
export async function modelVersionSnapshot(id: string, version: number): Promise<ModelVersionSnapshot> {
  if (!validId(id) || !Number.isSafeInteger(version) || version < 1) throw new ProductError("Invalid published Model version.");
  const snapshot = await productSourceJson<ModelVersionSnapshot>(`/v1/models/${encodeURIComponent(id)}/manifest?version=${version}`);
  if (snapshot.id !== id || snapshot.version !== version || !Array.isArray(snapshot.variants) ||
    !Array.isArray(snapshot.placements) || !Array.isArray(snapshot.views) ||
    snapshot.variants.length > 250 || snapshot.variants.some(item => !item || typeof item.id !== "string" || !validId(item.id)) || new Set(snapshot.variants.map(item => item.id)).size !== snapshot.variants.length) {
    throw new ProductError("The bound Model snapshot is unavailable or invalid.", 409);
  }
  return snapshot;
}

export function assertModelSourceMatches(product: StoreProduct, remote: Pick<RemoteModel, "id" | "publishedVersion" | "variants">) {
  if (remote.id !== product.sourceId || remote.publishedVersion !== product.sourceVersion) {
    throw new ProductError("Model version changed. Replace or reimport the model before publishing.", 409);
  }
  const remoteVariants = remote.variants;
  if (!Array.isArray(remoteVariants)) throw new ProductError("Printine returned incomplete Model variants.", 502);
  const matches = remoteVariants.length === 0
    ? product.variants.length === 1 && product.variants[0].sourceVariantId === null && optionsKey(product.variants[0].optionValues) === "[]"
    : product.variants.length === remoteVariants.length && new Set(product.variants.map((variant) => variant.sourceVariantId)).size === product.variants.length && product.variants.every((variant) => {
      const source = remoteVariants.find((item) => item.id === variant.sourceVariantId);
      return source && optionsKey(source.optionValues ?? {}) === optionsKey(variant.optionValues);
    });
  if (!matches) throw new ProductError("Model variants changed. Replace or reimport the model before publishing.", 409);
}

async function remoteDesign(id: string): Promise<RemoteDesign> {
  if (!validId(id)) throw new ProductError("Invalid design product ID.");
  const item = await productSourceJson<RemoteDesign>(`/v1/design-products/${encodeURIComponent(id)}`);
  if (item.id !== id || !item.title || !item.modelId || !Number.isInteger(item.revision) || !["easy_customize", "ready_to_buy"].includes(item.mode)) throw new ProductError("Printine returned incomplete design product details.", 502);
  if (item.model && (item.model.id !== item.modelId || item.model.frozenVersion !== item.modelVersion ||
    !Array.isArray(item.model.variants) || item.model.variants.length > 250 ||
    item.model.variants.some(variant => !variant || !validId(variant.id) || typeof variant.id !== "string") ||
    new Set(item.model.variants.map(variant => variant.id)).size !== item.model.variants.length)) {
    throw new ProductError("Printine returned invalid frozen design variants.", 502);
  }
  return item;
}

function insertVariant(db: DatabaseSync, productId: string, variant: { id?: string; sourceVariantId?: string | null; title: string; optionValues?: Record<string, string>; sku: string; priceCents?: number | null; compareAtCents?: number | null; status?: "active" | "draft"; sortOrder: number }) {
  db.prepare("INSERT INTO store_product_variants (id, product_id, source_variant_id, title, option_values_json, sku, price_cents, compare_at_cents, status, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(variant.id ?? `var_${randomUUID()}`, productId, variant.sourceVariantId ?? null, variant.title, JSON.stringify(variant.optionValues ?? {}), variant.sku, variant.priceCents ?? null, variant.compareAtCents ?? null, variant.status ?? "active", variant.sortOrder);
}

function insertModelVariants(db: DatabaseSync, productId: string, model: RemoteModel, pricingRules: PricingRules | null = null) {
  if (!model.variants?.length) {
    insertVariant(db, productId, { title: "Default", sku: generatedSku("POD", `${productId}:${model.id}:default`), sortOrder: 0 });
    return;
  }
  model.variants.forEach((variant, index) => insertVariant(db, productId, { sourceVariantId: variant.id, title: variant.name || Object.values(variant.optionValues ?? {}).join(" / ") || variant.id, optionValues: variant.optionValues, sku: generatedSku("POD", `${productId}:${model.id}:${variant.id}`), priceCents: defaultImportPrice("model", variant, pricingRules).priceCents, sortOrder: index }));
}

function modelOptions(model: RemoteModel): ProductOption[] {
  const byName = new Map<string, Set<string>>();
  for (const variant of model.variants ?? []) for (const [name, value] of Object.entries(variant.optionValues ?? {})) {
    if (!byName.has(name)) byName.set(name, new Set());
    byName.get(name)!.add(value);
  }
  return [...byName].map(([name, values]) => ({ name, values: [...values].map((value) => ({ value })) }));
}

export async function createProduct(input: { sourceKind: ProductSourceKind; sourceId?: string; title?: string; description?: string; sku?: string }) {
  const db = getDb();
  const id = `prd_${randomUUID()}`;
  const createdAt = now();
  let title = input.title?.trim() ?? "";
  let description = input.description?.trim() ?? "";
  let mode: ProductMode = "standard";
  let sourceId: string | null = null;
  let sourceVersion: number | null = null;
  let sourceModelId: string | null = null;
  let sourceAppId: string | null = null;
  let sourceEnvironment: string | null = null;
  let model: RemoteModel | null = null;
  let design: RemoteDesign | null = null;
  if (input.sourceKind === "model" || input.sourceKind === "design_product") {
    if (!input.sourceId) throw new ProductError("Choose a Printine source.");
    const connection = currentConnection();
    sourceAppId = connection.appId;
    sourceEnvironment = connection.environment;
    sourceId = input.sourceId;
    if (input.sourceKind === "model") {
      model = await remoteModel(sourceId);
      mode = "full_custom";
      title = model.name.trim(); description = model.description?.trim() ?? "";
      sourceVersion = model.publishedVersion; sourceModelId = model.id;
    } else {
      design = await remoteDesign(sourceId);
      mode = design.mode; title = design.title.trim(); description = design.description?.trim().slice(0, 2000) ?? "";
      sourceVersion = design.revision; sourceModelId = design.modelId;
    }
    const existing = db.prepare("SELECT id FROM store_products WHERE source_kind = ? AND source_app_id = ? AND source_environment = ? AND source_id = ?")
      .get(input.sourceKind, sourceAppId, sourceEnvironment, sourceId) as { id: string } | undefined;
    if (existing) return getProduct(existing.id)!;
  } else if (input.sourceKind === "manual") {
    if (!title || title.length > 200 || description.length > 2000 || !input.sku || !validSku(input.sku)) throw new ProductError("Enter a title, description and valid SKU.");
  } else throw new ProductError("Choose one of the three product sources.");
  if (!title || title.length > 200) throw new ProductError("Product title is invalid.");
  const pricingRules = input.sourceKind === "manual" ? null : readPricingSettings(db).rules;
  const slugBase = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "product";
  const slug = `${slugBase}-${id.slice(-8)}`;
  try {
    transaction(db, () => {
      db.prepare("INSERT INTO store_products (id, source_kind, customization_mode, source_id, source_version, source_model_id, source_app_id, source_environment, title, description, slug, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)")
        .run(id, input.sourceKind, mode, sourceId, sourceVersion, sourceModelId, sourceAppId, sourceEnvironment, title, description, slug, createdAt, createdAt);
      if (model) {
        db.prepare("UPDATE store_products SET options_json = ? WHERE id = ?").run(JSON.stringify(modelOptions(model)), id);
        insertModelVariants(db, id, model, pricingRules);
      } else if (design) {
        const frozen = design.model?.variants;
        if (frozen?.length) {
          const variantModel = { id: design.modelId, name: design.title, publishedVersion: design.model!.frozenVersion, variants: frozen };
          db.prepare("UPDATE store_products SET options_json=? WHERE id=?").run(JSON.stringify(modelOptions(variantModel)), id);
          frozen.forEach((variant, index) => insertVariant(db, id, { sourceVariantId: variant.id, title: variant.name || variant.id,
            optionValues: variant.optionValues, sku: generatedSku("DSN", `${id}:${variant.id}`), sortOrder: index }));
        } else insertVariant(db, id, { title: "Default", sku: generatedSku("DSN", id),
          priceCents: design.orderEligibility === undefined ? defaultImportPrice("design_product", design, pricingRules).priceCents : null,
          sortOrder: 0 });
      } else {
        insertVariant(db, id, { title: "Default", sku: input.sku!, sortOrder: 0 });
      }
    });
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("UNIQUE constraint failed")) throw new ProductError("That SKU or source is already used by another product.", 409);
    throw cause;
  }
  return getProduct(id)!;
}

export async function replaceModel(productId: string, modelId: string) {
  const product = getProduct(productId);
  if (!product) throw new ProductError("Product not found.", 404);
  if (product.sourceKind !== "model") throw new ProductError("Only Full Custom products can change models.", 409);
  const connection = currentConnection();
  if (product.sourceAppId && (product.sourceAppId !== connection.appId || product.sourceEnvironment !== connection.environment)) throw new ProductError("Reconnect the original Printine App before changing this model.", 409);
  const model = await remoteModel(modelId);
  const db = getDb();
  try {
    transaction(db, () => {
      // The delete and insert run in one transaction: old options, SKU, mapping and price cannot survive replacement.
      db.prepare("DELETE FROM store_product_variants WHERE product_id = ?").run(product.id);
      db.prepare("UPDATE store_products SET source_id = ?, source_version = ?, source_model_id = ?, source_app_id = ?, source_environment = ?, title = ?, description = ?, description_html = NULL, options_json = ?, model_presentation_json = NULL, product_attributes_json = NULL, status = 'draft', updated_at = ? WHERE id = ?")
        .run(model.id, model.publishedVersion, model.id, connection.appId, connection.environment, model.name, model.description ?? "", JSON.stringify(modelOptions(model)), now(), product.id);
      insertModelVariants(db, product.id, model);
    });
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("UNIQUE constraint failed")) throw new ProductError("This Model is already linked to another product or has conflicting variants.", 409);
    throw cause;
  }
  return getProduct(product.id)!;
}

export async function refreshDesign(productId: string, fromNotification = false) {
  const product = getProduct(productId);
  if (!product) throw new ProductError("Product not found.", 404);
  if (product.sourceKind !== "design_product") throw new ProductError("Only design work products can be refreshed.", 409);
  const connection = currentConnection();
  if (product.sourceAppId !== connection.appId || product.sourceEnvironment !== connection.environment) {
    throw new ProductError("Reconnect the original Printine App before refreshing this design.", 409);
  }
  const db = getDb(), ticket = randomUUID();
  db.prepare(`INSERT INTO store_design_sync(product_id,ticket) VALUES(?,?) ON CONFLICT(product_id) DO UPDATE SET ticket=excluded.ticket`)
    .run(product.id, ticket);
  let design: RemoteDesign | null;
  try { design = await remoteDesign(product.sourceId!); }
  catch (error) {
    if (!(error instanceof PrintineApiError) || error.status !== 404) throw error;
    design = null;
  }
  transaction(db, () => {
    const current = currentConnection(), stored = getProduct(productId);
    if (current.appId !== connection.appId || current.environment !== connection.environment ||
      stored?.sourceAppId !== current.appId || stored.sourceEnvironment !== current.environment ||
      stored.sourceId !== product.sourceId || !db.prepare("SELECT 1 FROM store_design_sync WHERE product_id=? AND ticket=?").get(productId, ticket)) return;
    if (!design || design.orderEligibility?.eligible === false) {
      db.prepare("UPDATE store_products SET status='draft',updated_at=? WHERE id=? AND status='published'").run(now(), product.id);
      return;
    }
    if (design.revision < Number(stored.sourceVersion)) return;
    const variants = design.model?.variants;
    // Historical catalog responses only supplied a synthetic Default SKU.
    // An explicit admin refresh preserves that replacement workflow.
    if (!variants?.length && design.orderEligibility === undefined && !fromNotification) {
      db.prepare("DELETE FROM store_product_variants WHERE product_id=?").run(stored.id);
      db.prepare(`UPDATE store_products SET source_version=?,source_model_id=?,customization_mode=?,title=?,options_json='[]',
        model_presentation_json=NULL,status='draft',updated_at=? WHERE id=?`).run(design.revision, design.modelId, design.mode, design.title, now(), stored.id);
      insertVariant(db, stored.id, { title: "Default", sku: generatedSku("DSN", stored.id), sortOrder: 0 });
      return;
    }
    const unchanged = design.revision === stored.sourceVersion && design.mode === stored.customizationMode &&
      design.modelId === stored.sourceModelId && (variants?.length
        ? variants.length === stored.variants.length && variants.every(variant => stored.variants.some(saved => saved.sourceVariantId === variant.id && optionsKey(saved.optionValues) === optionsKey(variant.optionValues ?? {})))
        : stored.variants.every(saved => saved.sourceVariantId === null));
    if (unchanged) return;
    const updated = new Set((variants ?? []).map(variant => variant.id));
    const continuity = design.modelId === stored.sourceModelId && design.mode === stored.customizationMode;
    const previousBySource = new Map(continuity ? stored.variants.map(variant => [variant.sourceVariantId, variant]) : []);
    const legacyDefault = continuity && variants?.length === 1 && stored.variants.length === 1 &&
      !stored.variants[0].sourceVariantId ? stored.variants[0] : null;
    const matching = new Set<string>();
    for (const [index, variant] of (variants ?? []).entries()) {
      const saved = previousBySource.get(variant.id) ?? legacyDefault;
      if (saved) {
        matching.add(saved.id);
        db.prepare("UPDATE store_product_variants SET source_variant_id=?,option_values_json=?,sort_order=? WHERE id=?")
          .run(variant.id, JSON.stringify(variant.optionValues ?? {}), index, saved.id);
      } else insertVariant(db, stored.id, { sourceVariantId: variant.id, title: variant.name || variant.id,
        optionValues: variant.optionValues, sku: generatedSku("DSN", `${stored.id}:${variant.id}`), sortOrder: index, status: "draft" });
    }
    if (!updated.size) {
      const saved = previousBySource.get(null);
      if (saved) matching.add(saved.id);
    }
    for (const old of stored.variants) if (!matching.has(old.id)) db.prepare("DELETE FROM store_product_variants WHERE id=?").run(old.id);
    if (!updated.size && !matching.size) insertVariant(db, stored.id, { title: "Default", sku: generatedSku("DSN", stored.id), sortOrder: 0 });
    const options = variants?.length ? modelOptions({ id: design.modelId, name: design.title, publishedVersion: design.model!.frozenVersion, variants }) : [];
    const keepPublished = continuity && updated.size > 0 && stored.variants.some(variant => matching.has(variant.id) && variant.status === "active" && variant.priceCents !== null);
    db.prepare(`UPDATE store_products SET source_version=?,source_model_id=?,customization_mode=?,options_json=?,
      model_presentation_json=NULL,status=CASE WHEN ?=1 THEN status ELSE 'draft' END,updated_at=? WHERE id=?`)
      .run(design.revision, design.modelId, design.mode, JSON.stringify(options), Number(keepPublished), now(), product.id);
  });
  return getProduct(product.id)!;
}

export async function syncDesignedProduct(event: { productId: string; appId: string; environment: string }) {
  const row = getDb().prepare(`SELECT id FROM store_products WHERE source_kind='design_product'
    AND source_id=? AND source_app_id=? AND source_environment=?`).get(event.productId, event.appId, event.environment) as { id: string } | undefined;
  if (row) await refreshDesign(row.id, true);
}

type VariantUpdate = { id?: string; title: string; sku: string; priceCents: number | null; compareAtCents: number | null; status: "active" | "draft" };
function parseVariantUpdates(value: unknown, product: StoreProduct): VariantUpdate[] {
  if (!Array.isArray(value) || value.length > 250) throw new ProductError("Invalid variants.");
  if (product.sourceKind !== "manual") {
    if (value.length !== product.variants.length) throw new ProductError("Imported variants cannot be added or removed.");
    const byId = new Map(product.variants.map((variant) => [variant.id, variant]));
    const seen = new Set<string>();
    return value.map((item) => {
      if (!item || typeof item !== "object") throw new ProductError("Invalid variant.");
      const row = item as Record<string, unknown>;
      const existing = byId.get(String(row.id));
      if (!existing) throw new ProductError("Imported Printine variant IDs are read-only.");
      const title = String(row.title ?? "").trim();
      if (!title || title.length > 120) throw new ProductError("Enter a variant display name of up to 120 characters.");
      if (seen.has(existing.id)) throw new ProductError("Each imported variant must appear exactly once.");
      seen.add(existing.id);
      const sku = String(row.sku ?? "").trim();
      if (!validSku(sku)) throw new ProductError("Enter a valid store SKU.");
      const status = row.status === undefined ? existing.status : row.status;
      if (status !== "active" && status !== "draft") throw new ProductError("Invalid variant status.");
      return { id: existing.id, title, sku, priceCents: parsePrice(row.priceCents), compareAtCents: parsePrice(row.compareAtCents ?? null), status };
    });
  }
  if (!value.length) throw new ProductError("A manual product needs at least one SKU.");
  const ids = new Set(product.variants.map((variant) => variant.id));
  return value.map((item) => {
    if (!item || typeof item !== "object") throw new ProductError("Invalid variant.");
    const row = item as Record<string, unknown>;
    const title = String(row.title ?? "").trim();
    const sku = String(row.sku ?? "").trim();
    if (!title || title.length > 120 || !validSku(sku)) throw new ProductError("Each variant needs a title and valid SKU.");
    const status = row.status === undefined ? "active" : row.status;
    if (status !== "active" && status !== "draft") throw new ProductError("Invalid variant status.");
    return { id: typeof row.id === "string" && ids.has(row.id) ? row.id : undefined, title, sku, priceCents: parsePrice(row.priceCents), compareAtCents: parsePrice(row.compareAtCents ?? null), status };
  });
}

function parseOptions(value: unknown): ProductOption[] {
  if (!Array.isArray(value) || value.length > 4) throw new ProductError("Invalid product options.");
  const options = value.map((entry) => {
    if (!entry || typeof entry !== "object") throw new ProductError("Invalid product option.");
    const row = entry as Record<string, unknown>;
    const name = String(row.name ?? "").trim();
    if (!name || name.length > 50 || !Array.isArray(row.values) || row.values.length > 30) throw new ProductError("Check option names and values.");
    const values = row.values.map((entry) => {
      if (!entry || typeof entry !== "object") throw new ProductError("Invalid option value.");
      const item = entry as Record<string, unknown>;
      const value = String(item.value ?? "").trim();
      const colorHex = item.colorHex;
      if (!value || value.length > 60 || (colorHex !== undefined && (typeof colorHex !== "string" || !/^#[0-9a-fA-F]{6}$/.test(colorHex)))) throw new ProductError("Check option values and colors.");
      return colorHex ? { value, colorHex: colorHex as string } : { value };
    });
    if (new Set(values.map((item) => item.value.toLowerCase())).size !== values.length) throw new ProductError("Option values must be unique.");
    return { name, values };
  });
  if (new Set(options.map((item) => item.name.toLowerCase())).size !== options.length) throw new ProductError("Option names must be unique.");
  return options;
}

function parsePrice(value: unknown): number | null {
  if (value === null || value === "") return null;
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > 100_000_000) throw new ProductError("Enter a valid price in cents.");
  return Number(value);
}

function parseModelPresentation(value: unknown, product: StoreProduct): ModelPresentation | null {
  if (product.sourceKind === "manual") throw new ProductError("Only Printine products can edit their packaging and production estimate.", 409);
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ProductError("Invalid Model display data.");
  const data = value as Record<string, unknown>;
  if (!Array.isArray(data.sizeChart) || data.sizeChart.length !== product.variants.length) {
    throw new ProductError("The size chart must contain every current variant.");
  }
  const variantIds = new Set(product.variants.map((variant) => variant.id));
  const seenVariants = new Set<string>();
  const metric = (raw: unknown) => {
    if (raw === null || raw === "") return null;
    if (typeof raw !== "number" && (typeof raw !== "string" || !/^\d+(?:\.\d{1,3})?$/.test(raw.trim()))) throw new ProductError("Measurements must be positive numbers with up to three decimal places.");
    const number = Number(raw);
    if (!Number.isFinite(number) || number < 0 || number > 1_000_000_000) throw new ProductError("Measurement is out of range.");
    return number;
  };
  const sizeChart: ModelSizeRow[] = data.sizeChart.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ProductError("Invalid size chart row.");
    const row = item as Record<string, unknown>;
    const variantId = row.variantId;
    if (typeof variantId !== "string" || !variantIds.has(variantId) || seenVariants.has(variantId)) throw new ProductError("The size chart must match the current product variants.");
    seenVariants.add(variantId);
    return { variantId, lengthCm: metric(row.lengthCm), widthCm: metric(row.widthCm), heightCm: metric(row.heightCm), weightGrams: metric(row.weightGrams), volumeCm3: metric(row.volumeCm3) };
  });
  const productionDay = (raw: unknown) => {
    if (raw === null || raw === "") return null;
    if (typeof raw !== "number" && (typeof raw !== "string" || !/^\d+$/.test(raw.trim()))) throw new ProductError("Production days must be whole numbers.");
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0 || value > 3650) throw new ProductError("Production days must be between 0 and 3650.");
    return value;
  };
  const minInput = data.productionDaysMin === undefined ? product.modelPresentation?.productionDaysMin : data.productionDaysMin;
  const maxInput = data.productionDaysMax === undefined ? product.modelPresentation?.productionDaysMax : data.productionDaysMax;
  const productionDaysMin = minInput === undefined ? undefined : productionDay(minInput);
  const productionDaysMax = maxInput === undefined ? undefined : productionDay(maxInput);
  if (productionDaysMin !== undefined && productionDaysMax !== undefined && productionDaysMin !== null && productionDaysMax !== null && productionDaysMin > productionDaysMax) {
    throw new ProductError("Minimum production days cannot exceed maximum production days.");
  }
  let sourceReference = product.modelPresentation?.sourceReference;
  if (data.sourceReference !== undefined) {
    const reference = data.sourceReference as Record<string, unknown> | null;
    if (product.sourceKind !== "design_product" || !reference || reference.kind !== "design_model_reference" || reference.modelId !== product.sourceModelId ||
      !Number.isInteger(reference.publishedVersion) || Number(reference.publishedVersion) < 1 || typeof reference.fetchedAt !== "string" || !Number.isFinite(Date.parse(reference.fetchedAt))) {
      throw new ProductError("Invalid associated Model reference.");
    }
    sourceReference = { kind: "design_model_reference", modelId: product.sourceModelId!, publishedVersion: Number(reference.publishedVersion), fetchedAt: new Date(reference.fetchedAt).toISOString() };
  }
  return { sizeChart, ...(sourceReference ? { sourceReference } : {}), ...(productionDaysMin !== undefined ? { productionDaysMin } : {}), ...(productionDaysMax !== undefined ? { productionDaysMax } : {}) };
}

function parseProductAttributes(value: unknown): ModelDisplayAttribute[] {
  if (!Array.isArray(value) || value.length > 40) throw new ProductError("Provide at most 40 product attributes.");
  const seenAttributes = new Set<string>();
  const attributes = value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ProductError("Invalid product attribute.");
    const row = item as Record<string, unknown>;
    const code = typeof row.code === "string" ? row.code.trim() : "";
    const label = typeof row.label === "string" ? row.label.trim() : "";
    const attributeValue = typeof row.value === "string" ? row.value.trim() : "";
    if (!code || code.length > 100 || seenAttributes.has(code) || !label || label.length > 100 || !attributeValue || attributeValue.length > 500) {
      throw new ProductError("Check attribute names and values. Each attribute needs a unique code and a value.");
    }
    seenAttributes.add(code);
    return { code, label, value: attributeValue };
  });
  return attributes;
}

/** Shared publication rules for single-product edits and status-only bulk actions. */
export async function validateProductPublication(product: StoreProduct, variants: readonly Pick<StoreVariant, "status" | "priceCents">[] = product.variants) {
  if (!variants.some((variant) => variant.status === "active") || variants.some((variant) => variant.status === "active" && variant.priceCents === null)) throw new ProductError("Set a price for every active SKU before publishing.", 409);
  if (product.sourceKind === "manual") return null;
  const connection = currentConnection();
  if (connection.environment !== product.sourceEnvironment) throw new ProductError("Reconnect the original Printine environment or import this product in the current environment before publishing.", 409);
  if (product.sourceKind === "model") {
    assertModelSourceMatches(product, await pinnedModel(product));
  } else {
    if (connection.appId !== product.sourceAppId) throw new ProductError("Reconnect the original Printine App before publishing this design work.", 409);
    const remote = await remoteDesign(product.sourceId!);
    if (remote.revision !== product.sourceVersion || remote.mode !== product.customizationMode) throw new ProductError("Design work changed. Review the approved revision before publishing.", 409);
    if (remote.orderEligibility?.eligible === false || remote.mode === "ready_to_buy" && (!remote.orderEligibility?.eligible ||
      !remote.model?.variants.length || !variants.some(variant => variant.status === "active"))) {
      throw new ProductError(remote.orderEligibility?.reason || "Refresh the approved design and its orderable specifications before publishing.", 409);
    }
    if (remote.model?.variants.length && product.variants.some(variant => !remote.model!.variants.some(frozen => frozen.id === variant.sourceVariantId))) {
      throw new ProductError("Refresh the approved design to map its frozen specifications before publishing.", 409);
    }
  }
  return connection;
}

/** Call inside a synchronous transaction, after upstream validation has completed. */
export function applyProductPublicationConnection(db: DatabaseSync, product: StoreProduct, connection: NonNullable<Awaited<ReturnType<typeof validateProductPublication>>>, stored = getProduct(product.id)) {
  const current = currentConnection();
  if (current.appId !== connection.appId || current.environment !== connection.environment || !stored ||
    stored.sourceId !== product.sourceId || stored.sourceVersion !== product.sourceVersion || stored.sourceAppId !== product.sourceAppId || stored.sourceEnvironment !== product.sourceEnvironment ||
    JSON.stringify(stored.variants.map((variant) => [variant.id, variant.sourceVariantId, variant.optionValues])) !== JSON.stringify(product.variants.map((variant) => [variant.id, variant.sourceVariantId, variant.optionValues]))) {
    throw new ProductError("The Printine connection or product source changed while saving. Reload the product and try again.", 409);
  }
  if (product.sourceKind === "model" && product.sourceAppId !== connection.appId) {
    if (db.prepare("SELECT 1 FROM store_products WHERE source_kind = 'model' AND source_id = ? AND source_app_id = ? AND source_environment = ? AND id <> ?")
      .get(product.sourceId, connection.appId, connection.environment, product.id)) {
      throw new ProductError("This Model is already imported for the current Printine App. Edit that product instead.", 409);
    }
    // Public models can be reconnected; private drafts and frozen orders keep their App.
    db.prepare("UPDATE store_products SET source_app_id = ? WHERE id = ?").run(connection.appId, product.id);
  }
}

export async function saveProduct(productId: string, input: Record<string, unknown>) {
  const product = getProduct(productId);
  if (!product) throw new ProductError("Product not found.", 404);
  if (["sourceKind", "customizationMode", "sourceId", "sourceVersion", "sourceModelId", "sourceAppId", "sourceEnvironment"].some((field) => field in input)) throw new ProductError("Product source and mode cannot be changed here.", 409);
  const title = input.title === undefined ? product.title : String(input.title).trim();
  const description = input.description === undefined ? product.description : String(input.description).trim();
  const descriptionHtml = input.descriptionHtml === undefined ? input.description === undefined ? product.descriptionHtml : null : input.descriptionHtml === null ? null : typeof input.descriptionHtml === "string" ? sanitizeProductDescriptionHtml(input.descriptionHtml) : null;
  const slug = input.slug === undefined ? product.slug : String(input.slug).trim();
  const seoTitle = input.seoTitle === undefined ? product.seoTitle : String(input.seoTitle).trim();
  const seoDescription = input.seoDescription === undefined ? product.seoDescription : String(input.seoDescription).trim();
  const productAttributes = input.productAttributes === undefined ? product.productAttributes : parseProductAttributes(input.productAttributes);
  const imageIds = input.imageIds === undefined ? product.imageIds : input.imageIds;
  const sourceImageHidden = input.sourceImageHidden === undefined ? product.sourceImageHidden : input.sourceImageHidden;
  let mediaPreferences = product.mediaPreferences ?? { order: [], hidden: [] };
  if (input.mediaPreferences !== undefined) {
    try { mediaPreferences = parseMediaPreferences(input.mediaPreferences); }
    catch { throw new ProductError("Invalid media preferences."); }
  }
  const tags = input.tags === undefined ? product.tags : input.tags;
  const options = input.options === undefined ? product.options : parseOptions(input.options);
  const modelPresentation = input.modelPresentation === undefined ? product.modelPresentation : parseModelPresentation(input.modelPresentation, product);
  const status = input.status === undefined ? product.status : input.status;
  const categoryIds = input.categoryIds === undefined ? product.categoryIds : input.categoryIds;
  const collectionIds = input.collectionIds === undefined ? product.collectionIds : input.collectionIds;
  if (!title || title.length > 200 || description.length > 10000 || (status !== "draft" && status !== "published")) throw new ProductError("Check title, description and status.");
  if (input.descriptionHtml !== undefined && input.descriptionHtml !== null && (typeof input.descriptionHtml !== "string" || input.descriptionHtml.length > 50000)) throw new ProductError("Description is too long.");
  if (descriptionHtml && descriptionHtml.length > 50000) throw new ProductError("Description is too long.");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100 || seoTitle.length > 200 || seoDescription.length > 400) throw new ProductError("Check SEO fields.");
  if (!Array.isArray(tags) || tags.length > 30 || tags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.length > 50) || new Set(tags).size !== tags.length) throw new ProductError("Invalid tags.");
  if (!Array.isArray(imageIds) || imageIds.length > 12 || imageIds.some((id) => typeof id !== "string" || !validId(id)) || new Set(imageIds).size !== imageIds.length) throw new ProductError("Choose up to 12 different product images.");
  if (typeof sourceImageHidden !== "boolean") throw new ProductError("Invalid source image preference.");
  if (product.sourceKind !== "manual" && JSON.stringify(options) !== JSON.stringify(product.options)) throw new ProductError("Imported Printine options cannot be edited. Replace the model instead.", 409);
  if (!uniqueIds(categoryIds) || !uniqueIds(collectionIds)) throw new ProductError("Invalid categories or collections.");
  const variants: VariantUpdate[] = input.variants === undefined ? product.variants.map((variant) => ({ id: variant.id, title: variant.title, sku: variant.sku, priceCents: variant.priceCents, compareAtCents: variant.compareAtCents, status: variant.status })) : parseVariantUpdates(input.variants, product);
  if (new Set(variants.map((variant) => variant.sku.toLowerCase())).size !== variants.length) throw new ProductError("SKUs must be unique.", 409);
  if (variants.some((variant) => variant.compareAtCents !== null && variant.priceCents !== null && variant.compareAtCents < variant.priceCents)) throw new ProductError("Compare-at price must be at least the selling price.");
  if (product.sourceKind === "manual" && options.length) {
    if (options.some((option) => option.values.length === 0)) throw new ProductError("Every manual option needs at least one value.");
    const combinations = options.reduce<string[]>((list, option) => list.flatMap((prefix) => option.values.map((item) => prefix ? `${prefix} / ${item.value}` : item.value)), [""]);
    if (combinations.length > 250 || variants.length !== combinations.length || new Set(variants.map((variant) => variant.title)).size !== variants.length || variants.some((variant) => !combinations.includes(variant.title))) throw new ProductError("Manual variants must match every option combination.");
  }
  const db = getDb();
  if (imageIds.some((id) => !imageExists(db, id))) throw new ProductError("Product image not found.", 409);
  const descriptionImages = descriptionHtml ? descriptionImageIds(descriptionHtml) : [];
  if (descriptionImages.length > 20 || descriptionImages.some((id) => !imageExists(db, id))) throw new ProductError("Description image not found or too many description images.", 409);
  if (db.prepare("SELECT 1 FROM store_products WHERE slug = ? AND id <> ?").get(slug, product.id)) throw new ProductError("That slug is already used.", 409);
  if (categoryIds.some((id) => !db.prepare("SELECT 1 FROM catalog_categories WHERE id = ?").get(id)) || collectionIds.some((id) => !db.prepare("SELECT 1 FROM catalog_collections WHERE id = ?").get(id))) throw new ProductError("A category or collection no longer exists.", 409);
  const publishConnection = status === "published" ? await validateProductPublication(product, variants) : null;
  try {
    transaction(db, () => {
      if (publishConnection) applyProductPublicationConnection(db, product, publishConnection);
      db.prepare("UPDATE store_products SET title = ?, description = ?, description_html = ?, slug = ?, seo_title = ?, seo_description = ?, tags_json = ?, product_attributes_json = ?, options_json = ?, model_presentation_json = ?, image_id = ?, source_image_hidden = ?, status = ?, updated_at = ? WHERE id = ?")
        .run(title, description, descriptionHtml, slug, seoTitle, seoDescription, JSON.stringify(tags), productAttributes ? JSON.stringify(productAttributes) : null, JSON.stringify(options), modelPresentation ? JSON.stringify(modelPresentation) : null, imageIds[0] ?? null, sourceImageHidden ? 1 : 0, status, now(), product.id);
      db.prepare("DELETE FROM store_product_images WHERE product_id = ?").run(product.id);
      const insertImage = db.prepare("INSERT INTO store_product_images (product_id, image_id, sort_order) VALUES (?, ?, ?)");
      imageIds.forEach((id, index) => insertImage.run(product.id, id, index));
      imageIds.forEach((id) => retainImage(db, id));
      db.prepare("INSERT INTO store_product_media_preferences(product_id,settings_json) VALUES (?,?) ON CONFLICT(product_id) DO UPDATE SET settings_json=excluded.settings_json").run(product.id, JSON.stringify(mediaPreferences));
      descriptionImages.forEach((id) => retainImage(db, id));
      db.prepare("DELETE FROM catalog_category_products WHERE product_id = ?").run(product.id);
      db.prepare("DELETE FROM catalog_collection_products WHERE product_id = ?").run(product.id);
      const categoryLink = db.prepare("INSERT INTO catalog_category_products (category_id, product_id) VALUES (?, ?)");
      const collectionLink = db.prepare("INSERT INTO catalog_collection_products (collection_id, product_id) VALUES (?, ?)");
      (categoryIds as string[]).forEach((id) => categoryLink.run(id, product.id));
      (collectionIds as string[]).forEach((id) => collectionLink.run(id, product.id));
      if (product.sourceKind === "manual") {
        db.prepare("DELETE FROM store_product_variants WHERE product_id = ?").run(product.id);
        variants.forEach((variant, index) => insertVariant(db, product.id, { id: variant.id, title: variant.title, sku: variant.sku, priceCents: variant.priceCents, compareAtCents: variant.compareAtCents, status: variant.status, sortOrder: index }));
      } else {
        const update = db.prepare("UPDATE store_product_variants SET title = ?, sku = ?, price_cents = ?, compare_at_cents = ?, status = ? WHERE id = ? AND product_id = ?");
        variants.forEach((variant) => update.run(variant.title, variant.sku, variant.priceCents, variant.compareAtCents, variant.status, variant.id!, product.id));
      }
    });
    product.imageIds.filter((id) => !imageIds.includes(id)).forEach((id) => deleteUnusedImage(db, id));
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("UNIQUE constraint failed")) throw new ProductError("A SKU is already used by another product.", 409);
    throw cause;
  }
  return getProduct(product.id)!;
}

export function deleteProduct(productId: string, confirmName: string) {
  const product = getProduct(productId);
  if (!product) throw new ProductError("Product not found.", 404);
  if (confirmName !== product.title) throw new ProductError("Type the exact product title to confirm deletion.", 409);
  const db = getDb();
  transaction(db, () => {
    db.prepare("DELETE FROM catalog_category_products WHERE product_id = ?").run(product.id);
    db.prepare("DELETE FROM catalog_collection_products WHERE product_id = ?").run(product.id);
    db.prepare("DELETE FROM store_products WHERE id = ?").run(product.id);
  });
  product.imageIds.forEach((id) => deleteUnusedImage(db, id));
}

async function availableProduct(product: StoreProduct, current = connectionStatus()): Promise<StoreProduct | null> {
  if (product.status !== "published") return null;
  if (product.sourceKind === "manual") return product;
  if (!current.connected || current.appId !== product.sourceAppId || current.environment !== product.sourceEnvironment) return null;
  try {
    if (product.sourceKind === "model") {
      assertModelSourceMatches(product, await pinnedModel(product));
      return product;
    }
    const remote = await remoteDesign(product.sourceId!);
    return remote.revision === product.sourceVersion && remote.mode === product.customizationMode ? product : null;
  } catch { return null; }
}

/** A detail/asset request must not revalidate the entire remote catalog. */
export async function availablePublishedProduct(idOrSlug: string): Promise<StoreProduct | null> {
  const db = getDb();
  const row = db.prepare("SELECT * FROM store_products WHERE id = ? OR slug = ? ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1").get(idOrSlug, idOrSlug, idOrSlug) as ProductRow | undefined;
  const product = row ? hydrate([row], db)[0] : null;
  return product ? availableProduct(product) : null;
}

/** Local candidate for parallel preparation; detail rendering must still check live availability. */
export function publishedStorefrontProduct(idOrSlug: string): StoreProduct | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM store_products WHERE status = 'published' AND (id = ? OR slug = ?) ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1").get(idOrSlug, idOrSlug, idOrSlug) as ProductRow | undefined;
  if (!row) return null;
  const product = hydrate([row], db)[0], current = connectionStatus();
  return product.sourceKind === "manual" || current.connected && current.appId === product.sourceAppId && current.environment === product.sourceEnvironment ? product : null;
}

/** Catalog cards use the merchant's published SQLite data; no upstream request is needed. */
export function publishedStorefrontProducts(): StoreProduct[] {
  const db = getDb(), current = connectionStatus();
  return hydrate(db.prepare("SELECT * FROM store_products WHERE status = 'published' ORDER BY updated_at DESC").all() as ProductRow[], db)
    .filter(product => product.sourceKind === "manual" || current.connected &&
      current.appId === product.sourceAppId && current.environment === product.sourceEnvironment);
}

/** Live availability is still required for callers that need upstream publication validation. */
export async function availablePublishedProducts(): Promise<StoreProduct[]> {
  const products = publishedStorefrontProducts(), current = connectionStatus();
  const checked = await Promise.all(products.map(product => availableProduct(product, current)));
  return checked.filter((product): product is StoreProduct => product !== null);
}
