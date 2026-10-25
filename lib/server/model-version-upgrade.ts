import { createHash, randomUUID } from "node:crypto";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
import { connectionStatus } from "./printine";
import { productSourceJson } from "./product-source-reads";
import { getProduct, modelVersionSnapshot, ProductError, type StoreProduct } from "./products";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return "{" + Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",") + "}";
  return JSON.stringify(value) ?? "null";
}
const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const binding = (product: StoreProduct) => [product.sourceKind, product.sourceId, product.sourceVersion, product.sourceAppId, product.sourceEnvironment,
  product.variants.map(variant => [variant.id, variant.sourceVariantId, variant.optionValues])];
const identity = () => { const current = connectionStatus(); return [current.connected, current.appId, current.environment]; };
export type ModelUpgradePlan = {
  currentVersion: number; latestVersion: number; fingerprint: string; geometryChanged: boolean; blockers: string[];
  addedVariants: { id: string; title: string; optionValues: Record<string, string> }[];
};

async function inspect(id: string) {
  const product = getProduct(id);
  if (!product || product.sourceKind !== "model" || !product.sourceId || !product.sourceVersion) throw new ProductError("Only Full Custom Model products can upgrade their template.", 409);
  const connected = identity();
  if (!connected[0] || connected[1] !== product.sourceAppId || connected[2] !== product.sourceEnvironment) throw new ProductError("Reconnect this product's App and environment before upgrading.", 409);
  const remote = await productSourceJson<{ id?: string; publishedVersion?: number }>(`/v1/models/${encodeURIComponent(product.sourceId)}`);
  if (remote.id !== product.sourceId || !Number.isSafeInteger(remote.publishedVersion) || Number(remote.publishedVersion) < product.sourceVersion) throw new ProductError("Latest published Model unavailable.", 409);
  const latestVersion = remote.publishedVersion!;
  const currentRead = modelVersionSnapshot(product.sourceId, product.sourceVersion);
  const [current, latest] = await Promise.all([currentRead, latestVersion === product.sourceVersion ? currentRead : modelVersionSnapshot(product.sourceId, latestVersion)]);
  if (!latest.placements.length || latest.placements.some(item => !item || typeof item.id !== "string" ||
    !Number.isFinite(item.widthMm) || Number(item.widthMm) <= 0 || !Number.isFinite(item.heightMm) || Number(item.heightMm) <= 0) ||
    latest.views.some(view => !view || typeof view.id !== "string" || !Array.isArray(view.layers) || view.layers.some(layer =>
      !layer || typeof layer.role !== "string" || !layer.frame || ![layer.frame.x, layer.frame.y, layer.frame.width, layer.frame.height].every(Number.isFinite))))
    throw new ProductError("The new template contains invalid printable areas or preview layers.", 409);
  if (canonical(identity()) !== canonical(connected)) throw new ProductError("The Printine connection changed. Reload before upgrading.", 409);
  const blockers: string[] = [];
  for (const variant of latest.variants) if (variant.optionValues && (typeof variant.optionValues !== "object" || Array.isArray(variant.optionValues) ||
    Object.entries(variant.optionValues).some(([key, value]) => !key.trim() || key.length > 80 || typeof value !== "string" || !value.trim() || value.length > 80)))
    throw new ProductError("The new Model contains invalid specification mappings.", 502);
  for (const variant of product.variants) {
    const target = latest.variants.find(item => item.id === variant.sourceVariantId);
    if (variant.sourceVariantId === null && latest.variants.length === 0) continue;
    if (!target) blockers.push(`The new version removes ${variant.title}. Keep the current template until this specification is migrated.`);
    else if (canonical(target.optionValues ?? {}) !== canonical(variant.optionValues)) blockers.push(`The specification mapping for ${variant.title} changed. A manual migration is required.`);
  }
  const existing = new Set(product.variants.map(variant => variant.sourceVariantId));
  const addedVariants = latest.variants.filter(variant => !existing.has(variant.id)).map(variant => ({ id: variant.id,
    title: variant.name || Object.values(variant.optionValues ?? {}).join(" / ") || variant.id, optionValues: variant.optionValues ?? {} }));
  const plan: ModelUpgradePlan = { currentVersion: product.sourceVersion, latestVersion, blockers, addedVariants,
    geometryChanged: canonical(current.placements) !== canonical(latest.placements),
    fingerprint: digest([binding(product), connected, current, latest]) };
  return { product, latest, plan, connected };
}

export async function inspectModelUpgrade(id: string): Promise<ModelUpgradePlan> { return (await inspect(id)).plan; }

export async function upgradeModelVersion(id: string, input: { currentVersion: number; latestVersion: number; fingerprint: string }): Promise<StoreProduct> {
  const { product, latest, plan, connected } = await inspect(id);
  if (plan.currentVersion !== input.currentVersion || plan.latestVersion !== input.latestVersion || plan.fingerprint !== input.fingerprint)
    throw new ProductError("The Model or product binding changed. Review the new upgrade plan before continuing.", 409);
  if (plan.blockers.length) throw new ProductError(plan.blockers.join(" "), 409);
  if (plan.latestVersion === plan.currentVersion) return getProduct(id)!;
  const db = getDb();
  databaseTransaction(db, () => {
    const stored = getProduct(id);
    if (!stored || canonical(binding(stored)) !== canonical(binding(product)) || canonical(identity()) !== canonical(connected))
      throw new ProductError("The product or connection changed while upgrading. Reload and try again.", 409);
    // Keep every existing variant row, merchant price, SKU, image, preference and historical design/order untouched.
    const options = structuredClone(stored.options);
    plan.addedVariants.forEach((variant, index) => {
      for (const [name, value] of Object.entries(variant.optionValues)) {
        let option = options.find(item => item.name === name);
        if (!option) { option = { name, values: [] }; options.push(option); }
        if (!option.values.some(item => item.value === value)) option.values.push({ value });
      }
      const sku = `POD-${digest([id, latest.id, variant.id]).slice(0, 16).toUpperCase()}`;
      db.prepare(`INSERT INTO store_product_variants (id,product_id,source_variant_id,title,option_values_json,sku,status,sort_order)
        VALUES (?,?,?,?,?,?,'draft',?)`).run(`var_${randomUUID()}`, id, variant.id, variant.title, JSON.stringify(variant.optionValues), sku,
          Math.max(-1, ...stored.variants.map(item => item.sortOrder)) + index + 1);
    });
    db.prepare("UPDATE store_products SET source_version=?,options_json=?,updated_at=? WHERE id=?")
      .run(latest.version, JSON.stringify(options), Math.floor(Date.now() / 1000), id);
  });
  return getProduct(id)!;
}
