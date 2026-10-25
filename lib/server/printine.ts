import { databaseTransaction } from "./database-transaction";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, closeSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { getDb, databasePath } from "./db";
import { databaseContext } from "./database-context";

type ConnectionRow = { encrypted_key: string; key_suffix: string; app_id: string; workspace_id: string; environment: string; scopes_json: string; verified_at: number };
export type ConnectionStatus = { connected: boolean; keySuffix?: string; appId?: string; workspaceId?: string; environment?: string; scopes?: string[]; verifiedAt?: number; apiBaseUrl: string };
export type RemoteItem = { id: string; name?: string; title?: string; coverUrl?: string | null; previewUrl?: string | null; publishedVersion?: number; revision?: number; mode?: string; categories?: { name: string }[]; designer?: { name: string } };

const defaultBase = "https://api.printine.dev";
export function apiBaseUrl() {
  const url = new URL(process.env.PRINTINE_API_BASE_URL || defaultBase);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname))) {
    throw new Error("PRINTINE_API_BASE_URL must use HTTPS or a loopback HTTP address.");
  }
  return url.origin;
}

function encryptionKey() {
  const configured = process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY;
  if (configured) {
    const key = /^[a-f0-9]{64}$/i.test(configured) ? Buffer.from(configured, "hex") : Buffer.from(configured, "base64");
    if (key.length !== 32) throw new Error("PRINTINE_CREDENTIAL_ENCRYPTION_KEY must be 32 bytes (hex or base64).");
    return key;
  }
  if (databaseContext.getStore()) throw new Error("Configure PRINTINE_CREDENTIAL_ENCRYPTION_KEY before connecting Printine.");
  const path = `${databasePath()}.credentials.key`;
  try {
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error("Invalid local credential key file.");
    chmodSync(path, 0o600);
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const key = randomBytes(32);
    try {
      const fd = openSync(path, "wx", 0o600);
      try { writeFileSync(fd, key); } finally { closeSync(fd); }
      return key;
    } catch (writeError) {
      if ((writeError as NodeJS.ErrnoException).code === "EEXIST") return readFileSync(path);
      throw writeError;
    }
  }
}

function encrypt(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const bytes = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64");
}

function decrypt(value: string) {
  const bytes = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

function connectionRow(): ConnectionRow | undefined {
  return getDb().prepare("SELECT * FROM printine_connection WHERE id = 1").get() as ConnectionRow | undefined;
}

export function connectionStatus(): ConnectionStatus {
  const row = connectionRow();
  return row ? { connected: true, keySuffix: row.key_suffix, appId: row.app_id, workspaceId: row.workspace_id, environment: row.environment, scopes: JSON.parse(row.scopes_json) as string[], verifiedAt: row.verified_at, apiBaseUrl: apiBaseUrl() } : { connected: false, apiBaseUrl: apiBaseUrl() };
}

export class PrintineApiError extends Error {
  constructor(message: string, public status: number, public requestId?: string, public code?: string) { super(message); }
}

async function remoteFetch(path: string, apiKey: string, init: RequestInit = {}, acceptedStatuses: number[] = []): Promise<Response> {
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    ...init,
    headers: { ...Object.fromEntries(new Headers(init.headers)), Authorization: `Bearer ${apiKey}`, Accept: "application/json, image/webp" },
    cache: "no-store",
    signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  });
  if (!response.ok && !acceptedStatuses.includes(response.status)) {
    let message = `Printine API returned ${response.status}.`;
    let requestId: string | undefined, code: string | undefined;
    try {
      const payload = await response.json() as { error?: { message?: string; code?: unknown } | string; request_id?: unknown };
      const id = payload.request_id;
      if (typeof id === "string" && /^(?:req_[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(id)) requestId = id;
      if (payload.error && typeof payload.error === "object" && typeof payload.error.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(payload.error.code)) code = payload.error.code;
      // Key verification errors must never echo the submitted credential from an upstream response.
      if (path !== "/v1/key-info") {
        if (typeof payload.error === "string") message = payload.error;
        else if (payload.error?.message) message = payload.error.message;
      }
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

export async function validateAndSaveConnection(apiKey: string) {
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
  const previous = connectionRow();
  const db = getDb();
  databaseTransaction(db, () => {
    db.prepare("INSERT INTO printine_connection (id, encrypted_key, key_suffix, app_id, workspace_id, environment, scopes_json, verified_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET encrypted_key=excluded.encrypted_key, key_suffix=excluded.key_suffix, app_id=excluded.app_id, workspace_id=excluded.workspace_id, environment=excluded.environment, scopes_json=excluded.scopes_json, verified_at=excluded.verified_at")
      .run(encrypt(clean), clean.slice(-4), appId, workspaceId, environment, JSON.stringify(scopes), now);
    if (previous && (previous.app_id !== appId || previous.workspace_id !== workspaceId || previous.environment !== environment)) {
      db.prepare("UPDATE printine_products SET status = 'draft', updated_at = ?").run(now);
      db.prepare("UPDATE store_products SET status = 'draft', updated_at = ? WHERE source_kind <> 'manual'").run(now);
    }
  });
  return connectionStatus();
}

export async function verifySavedConnection() {
  const row = connectionRow();
  if (!row) throw new PrintineApiError("Connect a Printine API key first.", 409);
  const apiKey = decrypt(row.encrypted_key);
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

export function disconnect() { getDb().prepare("DELETE FROM printine_connection WHERE id = 1").run(); }

export async function printineRequest(path: string, init: RequestInit = {}, acceptedStatuses: number[] = []) {
  const row = connectionRow();
  if (!row) throw new PrintineApiError("Connect a Printine API key in Settings first.", 409);
  return remoteFetch(path, decrypt(row.encrypted_key), init, acceptedStatuses);
}
export const protectCredential = encrypt;
export const revealCredential = decrypt;
