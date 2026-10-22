import { getDb } from "./db";
import { protectCredential, revealCredential } from "./printine";

export type IntegrationProvider = "google" | "stripe";
type Row = { enabled: number; config_json: string; secrets_encrypted: string | null; updated_at: number };

export type Integration<C, S> = { enabled: boolean; config: Partial<C>; secrets: Partial<S>; updatedAt: number | null };

export function readIntegration<C extends object, S extends Record<string, string>>(provider: IntegrationProvider): Integration<C, S> {
  const row = getDb().prepare("SELECT enabled, config_json, secrets_encrypted, updated_at FROM integration_settings WHERE provider = ?")
    .get(provider) as Row | undefined;
  if (!row) return { enabled: false, config: {}, secrets: {}, updatedAt: null };
  return {
    enabled: row.enabled === 1,
    config: JSON.parse(row.config_json) as Partial<C>,
    secrets: row.secrets_encrypted ? JSON.parse(revealCredential(row.secrets_encrypted)) as Partial<S> : {},
    updatedAt: row.updated_at,
  };
}

/** Secrets omitted from `secrets` keep their saved value; pass an empty string to clear one. */
export function saveIntegration<C extends object, S extends Record<string, string>>(provider: IntegrationProvider, input: { enabled: boolean; config: C; secrets: Partial<S> }, actorId: string) {
  const current = readIntegration<C, S>(provider);
  const secrets: Record<string, string | undefined> = { ...current.secrets };
  for (const [key, value] of Object.entries(input.secrets) as [string, string | undefined][]) {
    if (value === undefined) continue;
    if (value) secrets[key] = value; else delete secrets[key];
  }
  getDb().prepare(`INSERT INTO integration_settings (provider, enabled, config_json, secrets_encrypted, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET enabled = excluded.enabled, config_json = excluded.config_json,
      secrets_encrypted = excluded.secrets_encrypted, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(provider, input.enabled ? 1 : 0, JSON.stringify(input.config), Object.keys(secrets).length ? protectCredential(JSON.stringify(secrets)) : null, Math.floor(Date.now() / 1000), actorId);
  return readIntegration<C, S>(provider);
}

export function secretHint(value: string | undefined) {
  return value ? `••••${value.slice(-4)}` : null;
}

export function publicOrigin(requestOrigin: string) {
  return (process.env.STORE_PUBLIC_ORIGIN || requestOrigin).replace(/\/+$/, "");
}
