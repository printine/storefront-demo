import { MAX_MODEL_UPDATE_BATCH, type ModelUpdateMap, type ModelUpdateReview, type ModelUpgradeItem, type ModelUpgradeOutcome } from "../admin/model-updates";
import { getDb } from "./db";
import { connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { getProduct, getProductsByIds, ProductError, type StoreProduct } from "./products";
import { inspectModelUpgrade, upgradeModelVersion } from "./model-version-upgrade";
import { withProductSourceReads } from "./product-source-reads";

const FRESH_MS = 15 * 60_000, COOLDOWN_MS = 15_000, BATCH_MS = 25_000;
type Check = { model_id: string; app_id: string; environment: string; latest_version: number | null; checked_at: number | null; attempted_at: number; error: string | null };
type Pool = { active: number; waiting: (() => void)[]; pending: Map<string, Promise<void>> };
const pools = new WeakMap<object, Pool>();
function pool() { const db = getDb(); let value = pools.get(db); if (!value) { value = { active: 0, waiting: [], pending: new Map() }; pools.set(db, value); } return value; }
async function limited<T>(work: () => Promise<T>) {
  const resource = pool();
  if (resource.active >= 4) await new Promise<void>(resolve => resource.waiting.push(resolve)); else resource.active++;
  try { return await work(); } finally { const next = resource.waiting.shift(); if (next) next(); else resource.active--; }
}
const key = (p: Pick<StoreProduct, "sourceId" | "sourceAppId" | "sourceEnvironment">) => JSON.stringify([p.sourceId, p.sourceAppId, p.sourceEnvironment]);
const eligible = (p: StoreProduct) => p.sourceKind === "model" && p.sourceVersion !== null && p.sourceId && p.sourceAppId && p.sourceEnvironment;
function connected(p: StoreProduct) {
  const c = connectionStatus();
  return c.connected && c.appId === p.sourceAppId && c.environment === p.sourceEnvironment;
}
export function modelUpdateIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_MODEL_UPDATE_BATCH || value.some(id => typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)))
    throw new ProductError(`Choose 1–${MAX_MODEL_UPDATE_BATCH} products.`, 422);
  return [...new Set(value as string[])];
}
/** Local metadata only. No upstream request, template, draft or order hydration. */
export function modelUpdateStatuses(products: StoreProduct[]): ModelUpdateMap {
  const rows = new Map((getDb().prepare("SELECT * FROM admin_model_update_checks").all() as Check[]).map(row =>
    [JSON.stringify([row.model_id, row.app_id, row.environment]), row]));
  const result: ModelUpdateMap = {};
  for (const product of products) if (eligible(product)) {
    const row = rows.get(key(product)), available = (row?.latest_version ?? 0) > product.sourceVersion!;
    const valid = connected(product), error = valid ? row?.error ?? null : "Reconnect this product’s original Printine App and environment.";
    result[product.id] = { productId: product.id, currentVersion: product.sourceVersion!, latestVersion: valid ? row?.latest_version ?? null : null,
      checkedAt: valid ? row?.checked_at ?? null : null, error,
      needsCheck: valid && (!row || (row.latest_version !== null && row.latest_version < product.sourceVersion!) || Date.now() - row.attempted_at >= (row.error ? 60_000 : FRESH_MS)),
      state: !valid ? "error" : available ? "available" : error ? "error" : row?.latest_version === product.sourceVersion ? "current" : "unknown" };
  }
  return result;
}
function cached(product: StoreProduct) {
  return getDb().prepare("SELECT * FROM admin_model_update_checks WHERE model_id=? AND app_id=? AND environment=?")
    .get(product.sourceId, product.sourceAppId, product.sourceEnvironment) as Check | undefined;
}
function saveCheck(product: StoreProduct, version: number | null, error: string | null) {
  const now = Date.now();
  getDb().prepare(`INSERT INTO admin_model_update_checks(model_id,app_id,environment,latest_version,checked_at,attempted_at,error)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(model_id,app_id,environment) DO UPDATE SET
    latest_version=COALESCE(excluded.latest_version,admin_model_update_checks.latest_version),
    checked_at=COALESCE(excluded.checked_at,admin_model_update_checks.checked_at),attempted_at=excluded.attempted_at,error=excluded.error`)
    .run(product.sourceId, product.sourceAppId, product.sourceEnvironment, version, version === null ? null : now, now, error);
}
async function check(product: StoreProduct, force: boolean, control: { deadline: number; unavailable: boolean }) {
  if (!connected(product)) return;
  const existing = cached(product), age = Date.now() - (existing?.attempted_at ?? 0);
  if (existing && age < (force || existing.latest_version !== null && existing.latest_version < product.sourceVersion! ? COOLDOWN_MS : existing.error ? 60_000 : FRESH_MS)) return;
  const resource = pool(), id = key(product), pending = resource.pending.get(id);
  if (pending) return pending;
  const task = limited(async () => {
    if (control.unavailable || Date.now() > control.deadline) return;
    try {
      const data = await (await printineRequest(`/v1/models/${encodeURIComponent(product.sourceId!)}`)).json() as { id?: string; publishedVersion?: number };
      if (data.id !== product.sourceId || !Number.isSafeInteger(data.publishedVersion) || data.publishedVersion! < product.sourceVersion!)
        throw new ProductError("Published Model version could not be verified.", 502);
      if (!connected(product)) return;
      saveCheck(product, data.publishedVersion!, null);
    } catch (cause) {
      if (cause instanceof PrintineApiError && [401, 403, 429, 500, 502, 503, 504].includes(cause.status)) control.unavailable = true;
      if (connected(product)) saveCheck(product, null, cause instanceof PrintineApiError && [401, 403].includes(cause.status)
        ? "Printine access needs attention. Check the connection and permissions."
        : "Could not check this Model. The current template is unchanged; retry later.");
    }
  });
  resource.pending.set(id, task);
  try { await task; } finally { if (resource.pending.get(id) === task) resource.pending.delete(id); }
}
export async function checkModelUpdates(value: unknown, force = false) {
  const ids = modelUpdateIds(value), products = getProductsByIds(ids), control = { deadline: Date.now() + BATCH_MS, unavailable: false };
  const models = new Map<string, StoreProduct>();
  for (const product of products) if (eligible(product)) models.set(key(product), product);
  await Promise.all([...models.values()].map(product => check(product, force, control)));
  return { updates: modelUpdateStatuses(products), modelCount: models.size };
}
const safeError = (cause: unknown) => cause instanceof ProductError || cause instanceof PrintineApiError ? cause.message : "Could not verify this update. Refresh and retry.";
export async function reviewModelUpdates(value: unknown): Promise<{ reviews: ModelUpdateReview[] }> {
  const ids = modelUpdateIds(value), deadline = Date.now() + BATCH_MS;
  let unavailable = false;
  const reviews = await withProductSourceReads(() => Promise.all(ids.map(id => limited(async (): Promise<ModelUpdateReview> => {
    const product = getProduct(id), base = { productId: id, title: product?.title ?? id, sourceId: product?.sourceId ?? null };
    try {
      if (!product || !eligible(product)) throw new ProductError("Only Full Custom Model products can upgrade their template.", 409);
      if (unavailable) throw new ProductError("Printine is temporarily unavailable. Review the remaining products later.", 503);
      if (Date.now() > deadline) throw new ProductError("Batch time limit reached. Review the remaining products again.", 503);
      const plan = await inspectModelUpgrade(id);
      const current = getProduct(id);
      if (!current || key(current) !== key(product) || current.sourceVersion !== product.sourceVersion) throw new ProductError("The product source changed. Review again.", 409);
      saveCheck(product, plan.latestVersion, null);
      return { ...base, plan, error: null };
    } catch (cause) {
      if (cause instanceof PrintineApiError && [401, 403, 429, 500, 502, 503, 504].includes(cause.status)) unavailable = true;
      return { ...base, plan: null, error: safeError(cause) };
    }
  }))));
  return { reviews };
}
export async function confirmModelUpdates(value: unknown): Promise<{ items: ModelUpgradeOutcome[] }> {
  if (!Array.isArray(value)) throw new ProductError("Review the upgrades first.", 422);
  modelUpdateIds(value.map(item => item?.productId));
  if (new Set(value.map(item => item.productId)).size !== value.length || value.some(item =>
    typeof item.sourceId !== "string" || !Number.isSafeInteger(item.currentVersion) || item.currentVersion < 1 ||
    !Number.isSafeInteger(item.latestVersion) || item.latestVersion <= item.currentVersion || typeof item.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(item.fingerprint)))
    throw new ProductError("Review the upgrades first.", 422);
  const deadline = Date.now() + BATCH_MS;
  let unavailable = false;
  const items = await withProductSourceReads(() => Promise.all((value as ModelUpgradeItem[]).map(input => limited(async (): Promise<ModelUpgradeOutcome> => {
    const product = getProduct(input.productId), base = { productId: input.productId, title: product?.title ?? input.productId };
    try {
      if (!product || !eligible(product) || product.sourceId !== input.sourceId || !connected(product)) throw new ProductError("The product source or connection changed. Review again.", 409);
      if (product.sourceVersion === input.latestVersion) return { ...base, outcome: "unchanged", error: null };
      if (unavailable) throw new ProductError("Printine is temporarily unavailable. Review and retry this product later.", 503);
      if (Date.now() > deadline) throw new ProductError("Not processed within this batch. Review and retry the remaining products.", 503);
      await upgradeModelVersion(input.productId, input);
      saveCheck(product, input.latestVersion, null);
      return { ...base, outcome: "updated", error: null };
    } catch (cause) {
      if (cause instanceof PrintineApiError && [401, 403, 429, 500, 502, 503, 504].includes(cause.status)) unavailable = true;
      return { ...base, outcome: "failed", error: safeError(cause) };
    }
  }))));
  return { items };
}
