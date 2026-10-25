import { databaseTransaction } from "./database-transaction";
import { createHash } from 'node:crypto';
import { getDb } from './db';
import { sealCredential, openCredentialSync, printineCredentialContext } from './credential-crypto';
import { deploymentSecret } from './credential-bindings';

type ConnectionRow = { encrypted_key: string; key_suffix: string; app_id: string; workspace_id: string; environment: string; scopes_json: string; verified_at: number };
export type ConnectionStatus = { connected: boolean; keySuffix?: string; appId?: string; workspaceId?: string; environment?: string; scopes?: string[]; verifiedAt?: number; configured?: boolean; credentialSource?: "worker" | "database" | "none"; apiBaseUrl: string };
export type RemoteItem = { id: string; name?: string; title?: string; coverUrl?: string | null; previewUrl?: string | null; publishedVersion?: number; revision?: number; mode?: string; categories?: { name: string }[]; designer?: { name: string } };

const defaultBase = "https://api.printine.dev";
export function apiBaseUrl() {
  const url = new URL(process.env.PRINTINE_API_BASE_URL || defaultBase);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname))) {
    throw new Error("PRINTINE_API_BASE_URL must use HTTPS or a loopback HTTP address.");
  }
  return url.origin;
}

function connectionRow(): ConnectionRow | undefined {
  return getDb().prepare("SELECT * FROM printine_connection WHERE id = 1").get() as ConnectionRow | undefined;
}

function managedRecord(key: string) { return JSON.stringify({ source: 'worker', fingerprint: createHash('sha256').update(key).digest('hex') }); }
export function connectionStatus(): ConnectionStatus {
  const row = connectionRow(), managed = deploymentSecret('PRINTINE_APP_API_KEY');
  const connected = Boolean(row && (managed ? row.encrypted_key === managedRecord(managed) : !(row.encrypted_key??'').includes('"source":"worker"')));
  const safe = { configured: Boolean(managed || row), credentialSource: managed ? 'worker' as const : row ? 'database' as const : 'none' as const, apiBaseUrl: apiBaseUrl() };
  return connected && row ? { ...safe, connected: true, ...(!managed ? { keySuffix: row.key_suffix?.slice(-4) } : {}), appId: row.app_id, workspaceId: row.workspace_id, environment: row.environment, scopes: JSON.parse(row.scopes_json) as string[], verifiedAt: row.verified_at } : { ...safe, connected: false };
}

export class PrintineApiError extends Error {
  constructor(message: string, public status: number, public requestId?: string, public code?: string) { super(message); }
}

async function remoteFetch(path: string, apiKey: string, init: RequestInit = {}, acceptedStatuses: number[] = []): Promise<Response> {
  let response: Response;
  try { response = await fetch(`${apiBaseUrl()}${path}`, {
    ...init,
    headers: { ...Object.fromEntries(new Headers(init.headers)), Authorization: `Bearer ${apiKey}`, Accept: "application/json, image/webp" },
    cache: "no-store",
    signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  }); } catch { throw new PrintineApiError("The Printine service could not be reached. Try again later.", 502); }
  if (!response.ok && !acceptedStatuses.includes(response.status)) {
    let message = `Printine API returned ${response.status}.`;
    let requestId: string | undefined, code: string | undefined;
    try {
      const payload = await response.json() as { error?: { message?: string; code?: unknown } | string; request_id?: unknown };
      const id = payload.request_id;
      if (typeof id === "string" && !id.includes(apiKey) && /^(?:req_[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(id)) requestId = id;
      if (payload.error && typeof payload.error === "object" && typeof payload.error.code === "string" && !payload.error.code.includes(apiKey) && /^[A-Z][A-Z0-9_]{0,63}$/.test(payload.error.code)) code = payload.error.code;
    } catch { /* Keep generic status. */ }
    if (path === "/v1/key-info") {
      message = response.status === 401 ? "The Printine API key is invalid or has been revoked. Replace the key to reconnect."
        : response.status === 403 ? "The Printine API key does not have access to this connection. Check its permissions."
        : "Could not verify the Printine API key. Try again later.";
    }
    throw new PrintineApiError(message.replaceAll(apiKey, "[redacted]"), response.status, requestId, code);
  }
  return response;
}

export async function validateAndSaveConnection(apiKey: string, managed = false) {
  const original=connectionRow();
  if (!managed && deploymentSecret('PRINTINE_APP_API_KEY')) throw new PrintineApiError('This API key is managed by deployment. Update its Worker Secret instead.', 409);
  const clean = apiKey.trim();
  if (clean.length < 16 || clean.length > 512 || /\s/.test(clean)) throw new PrintineApiError("Enter a valid Printine App API key.", 400);
  const envelope = await (await remoteFetch("/v1/key-info", clean)).json() as { data?: Record<string, unknown> };
  const payload = envelope.data ?? {};
  const appId = payload.appId;
  const workspaceId = payload.workspaceId;
  const environment = payload.environment;
  const scopes = payload.scopes;
  if (typeof appId !== "string" || typeof workspaceId !== "string" || typeof environment !== "string" || !Array.isArray(scopes) || !scopes.every((s) => typeof s === "string")) {
    throw new PrintineApiError("Printine returned an unexpected key verification response.", 502);
  }
  if ([appId, workspaceId, environment, ...scopes].some((value) => value.includes(clean))) {
    throw new PrintineApiError("Printine returned an unexpected key verification response.", 502);
  }
  if (!scopes.includes("models:read") && !scopes.includes("designs:read")) throw new PrintineApiError("The key needs models:read or designs:read to browse products.", 403);
  const now = Math.floor(Date.now() / 1000);
  const encrypted = managed ? managedRecord(clean) : await sealCredential(clean, printineCredentialContext({ app_id: appId, workspace_id: workspaceId, environment }));
  const previous = connectionRow();
  const db = getDb();
  databaseTransaction(db, () => {
    if(connectionRow()?.encrypted_key!==original?.encrypted_key)throw new PrintineApiError('The API connection changed. Reload before replacing it.',409);
    db.prepare("INSERT INTO printine_connection (id, encrypted_key, key_suffix, app_id, workspace_id, environment, scopes_json, verified_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET encrypted_key=excluded.encrypted_key, key_suffix=excluded.key_suffix, app_id=excluded.app_id, workspace_id=excluded.workspace_id, environment=excluded.environment, scopes_json=excluded.scopes_json, verified_at=excluded.verified_at")
      .run(encrypted, managed ? "" : clean.slice(-4), appId, workspaceId, environment, JSON.stringify(scopes), now);
    if (previous && (previous.app_id !== appId || previous.workspace_id !== workspaceId || previous.environment !== environment)) {
      db.prepare("UPDATE printine_products SET status = 'draft', updated_at = ?").run(now);
      db.prepare("UPDATE store_products SET status = 'draft', updated_at = ? WHERE source_kind <> 'manual'").run(now);
    }
  });
  return connectionStatus();
}

export async function verifySavedConnection() {
  const managed = deploymentSecret('PRINTINE_APP_API_KEY');
  if (managed) return validateAndSaveConnection(managed, true);
  const row = connectionRow();
  if (!row) throw new PrintineApiError("Connect a Printine API key first.", 409);
  const apiKey = openCredentialSync(row.encrypted_key, printineCredentialContext(row));
  const envelope = await (await remoteFetch("/v1/key-info", apiKey)).json() as { data?: Record<string, unknown> };
  const payload = envelope.data ?? {};
  if (payload.appId !== row.app_id || payload.workspaceId !== row.workspace_id || payload.environment !== row.environment) {
    throw new PrintineApiError("The connected App identity changed. Reconnect the key.", 409);
  }
  if (!Array.isArray(payload.scopes) || !payload.scopes.every((scope) => typeof scope === "string" && !scope.includes(apiKey))) throw new PrintineApiError("Invalid scope response from Printine.", 502);
  getDb().prepare("UPDATE printine_connection SET scopes_json = ?, verified_at = ? WHERE id = 1")
    .run(JSON.stringify(payload.scopes), Math.floor(Date.now() / 1000));
  return connectionStatus();
}

export function disconnect() { if (deploymentSecret('PRINTINE_APP_API_KEY')) throw new PrintineApiError('This API key is managed by deployment. Remove its Worker Secret through deployment configuration.', 409); getDb().prepare("DELETE FROM printine_connection WHERE id = 1").run(); }

export async function printineRequest(path: string, init: RequestInit = {}, acceptedStatuses: number[] = []) {
  const row = connectionRow();
  if (!row || !connectionStatus().connected) throw new PrintineApiError('Verify the Printine API connection in Settings first.', 409);
  return remoteFetch(path, deploymentSecret('PRINTINE_APP_API_KEY') ?? openCredentialSync(row.encrypted_key, printineCredentialContext(row)), init, acceptedStatuses);
}
export const protectCredential = sealCredential;
export const revealCredential = openCredentialSync;
