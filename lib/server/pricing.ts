import { parsePricingRules, parsePricingUpdate, type PricingSettings } from "../pricing";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";

/** No implicit exchange rate: defaults apply only after a merchant saves valid rules. */
export function readPricingSettings(db = getDb()): PricingSettings {
  const row = db.prepare("SELECT config_json, version, updated_at FROM store_pricing_settings WHERE id = 1").get() as { config_json: string; version: number; updated_at: number } | undefined;
  if (!row) return { rules: null, version: 0, updatedAt: null };
  let value: unknown;
  try { value = JSON.parse(row.config_json); } catch { throw new Error("The saved pricing configuration is invalid."); }
  const rules = parsePricingRules(value);
  if (!rules || !Number.isSafeInteger(row.version) || row.version < 1 || !Number.isSafeInteger(row.updated_at)) throw new Error("The saved pricing configuration is invalid.");
  return { rules, version: row.version, updatedAt: row.updated_at };
}

export function savePricingSettings(value: unknown, db = getDb()): PricingSettings | null {
  const input = parsePricingUpdate(value);
  if (!input) throw new Error("Invalid pricing rules.");
  return databaseTransaction(db, () => {
    const current = readPricingSettings(db);
    if (current.version !== input.version) return null;
    const saved = { rules: input.rules, version: current.version + 1, updatedAt: Math.floor(Date.now() / 1000) };
    db.prepare("INSERT INTO store_pricing_settings (id, config_json, version, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json, version=excluded.version, updated_at=excluded.updated_at")
      .run(JSON.stringify(saved.rules), saved.version, saved.updatedAt);
    return saved;
  });
}
