import { databaseTransaction } from './database-transaction';
import { getDb } from './db';
import { sealCredential, openCredentialSync, integrationCredentialContext } from './credential-crypto';
import { assertDynamicCredential, deploymentSecret, maskedCredential, CredentialStorageError, type CredentialBinding } from './credential-bindings';
export type IntegrationProvider = 'google' | 'stripe';
const fields = { google: { clientSecret: 'GOOGLE_CLIENT_SECRET' }, stripe: { secretKey: 'STRIPE_SECRET_KEY', webhookSecret: 'STRIPE_WEBHOOK_SECRET' } } as const;
type Row = { enabled: number; config_json: string; secrets_encrypted: string | null; updated_at: number };
export type Integration<C, S> = { enabled: boolean; config: Partial<C>; secrets: Partial<S>; updatedAt: number | null; sources: Record<string, 'worker' | 'database' | 'none'> };
function stored<C, S>(provider: IntegrationProvider) {
  const row = getDb().prepare('SELECT enabled,config_json,secrets_encrypted,updated_at FROM integration_settings WHERE provider=?').get(provider) as Row | undefined;
  const raw = JSON.parse(row?.config_json ?? '{}') as { clientId?: string };
  const config = (provider === 'google' ? { clientId: typeof raw.clientId === 'string' ? raw.clientId : '' } : {}) as Partial<C>;
  const allManaged = Object.values(fields[provider]).every(name => deploymentSecret(name));
  const secrets = row?.secrets_encrypted && !allManaged ? JSON.parse(openCredentialSync(row.secrets_encrypted, integrationCredentialContext(provider, raw.clientId))) as Partial<S> : {};
  return { enabled: row?.enabled === 1, config, secrets, updatedAt: row?.updated_at ?? null };
}
export function readIntegration<C extends object, S extends Record<string, string>>(provider: IntegrationProvider): Integration<C, S> {
  const current = stored<C, S>(provider), secrets = { ...current.secrets } as Record<string, string>, sources: Integration<C, S>['sources'] = {};
  for (const [field, name] of Object.entries(fields[provider])) {
    const managed = deploymentSecret(name as CredentialBinding);
    if (managed) secrets[field] = managed;
    sources[field] = managed ? 'worker' : secrets[field] ? 'database' : 'none';
  }
  return { ...current, secrets: secrets as Partial<S>, sources };
}
/** Blank/omitted inputs retain stored secrets. Explicit removal uses removeSecrets. */
export async function saveIntegration<C extends object, S extends Record<string, string>>(provider: IntegrationProvider, input: { enabled: boolean; config: C; secrets: Partial<S>; removeSecrets?: string[] }, actorId: string) {
  if (Object.keys(input.config).some(key => provider !== 'google' || key !== 'clientId')) throw new CredentialStorageError('Unsupported integration configuration field.', 400);
  if (input.removeSecrets !== undefined && (!Array.isArray(input.removeSecrets) || input.removeSecrets.length > 3 || input.removeSecrets.some(field => typeof field !== 'string'))) throw new CredentialStorageError('Choose valid credentials to remove.', 400);
  const row = getDb().prepare('SELECT secrets_encrypted,config_json FROM integration_settings WHERE provider=?').get(provider) as { secrets_encrypted: string | null; config_json: string } | undefined;
  const oldConfig = JSON.parse(row?.config_json ?? '{}') as { clientId?: string };
  if(Object.keys(fields[provider]).some(field=>typeof (oldConfig as Record<string,unknown>)[field]==='string'&&(oldConfig as Record<string,unknown>)[field]))throw new CredentialStorageError('Legacy plaintext credentials require verified migration before saving settings.',409);
  const secrets: Record<string, string> = row?.secrets_encrypted ? JSON.parse(openCredentialSync(row.secrets_encrypted, integrationCredentialContext(provider, oldConfig.clientId))) : {};
  for (const [field, value] of Object.entries(input.secrets)) {
    if (!Object.hasOwn(fields[provider], field) || typeof value !== 'string') throw new CredentialStorageError('Unsupported credential field.', 400);
    assertDynamicCredential((fields[provider] as Record<string, CredentialBinding>)[field], Boolean(value));
    if (value) secrets[field] = value;
  }
  for (const field of input.removeSecrets ?? []) {
    if (!Object.hasOwn(fields[provider], field)) throw new CredentialStorageError('Unsupported credential removal.', 400);
    assertDynamicCredential((fields[provider] as Record<string, CredentialBinding>)[field], true); delete secrets[field];
  }
  const clientId = (input.config as { clientId?: string }).clientId;
  const encrypted = Object.keys(secrets).length ? await sealCredential(JSON.stringify(secrets), integrationCredentialContext(provider, clientId)) : null;
  databaseTransaction(getDb(),()=>{const current=getDb().prepare('SELECT secrets_encrypted,config_json FROM integration_settings WHERE provider=?').get(provider) as {secrets_encrypted:string|null;config_json:string}|undefined;if((current?.secrets_encrypted??null)!==(row?.secrets_encrypted??null)||(current?.config_json??'{}')!==(row?.config_json??'{}'))throw new CredentialStorageError('Integration settings changed. Reload before saving.',409);
  getDb().prepare(`INSERT INTO integration_settings(provider,enabled,config_json,secrets_encrypted,updated_at,updated_by) VALUES(?,?,?,?,?,?) ON CONFLICT(provider) DO UPDATE SET enabled=excluded.enabled,config_json=excluded.config_json,secrets_encrypted=excluded.secrets_encrypted,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
    .run(provider, input.enabled ? 1 : 0, JSON.stringify(input.config), encrypted, Math.floor(Date.now() / 1000), actorId);});
  return readIntegration<C, S>(provider);
}
export const secretHint = maskedCredential;
export function publicOrigin(requestOrigin: string) { return (process.env.STORE_PUBLIC_ORIGIN || requestOrigin).replace(/\/+$/, ''); }
