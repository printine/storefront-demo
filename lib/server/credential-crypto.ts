import { createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { databasePath } from './db';
import { databaseContext } from './database-context';
import { CredentialStorageError, deploymentSecret } from './credential-bindings';

type Envelope = { v: 2; alg: 'A256GCM'; kid: string; context: string; iv: string; ciphertext: string };
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
function decodeKey(value: string) {
  const bytes = /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value, 'hex') : /^[A-Za-z0-9+/]{43}=$/.test(value) ? Buffer.from(value, 'base64') : null;
  if (!bytes || bytes.length !== 32) throw new CredentialStorageError();
  return bytes;
}
function localKey(create = false) {
  if (databaseContext.getStore() || process.env.NODE_ENV === 'production') throw new CredentialStorageError();
  const path = databasePath() + '.credentials.key';
  try { const bytes = readFileSync(path); if (bytes.length !== 32) throw new CredentialStorageError(); chmodSync(path, 0o600); return bytes; }
  catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT' || !create) throw new CredentialStorageError();
    const bytes = randomBytes(32);
    try { const fd = openSync(path, 'wx', 0o600); try { writeFileSync(fd, bytes); } finally { closeSync(fd); } return bytes; }
    catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'EEXIST') { const bytes = readFileSync(path); if (bytes.length === 32) return bytes; } throw new CredentialStorageError(); }
  }
}
function keyRing(createLocal = false) {
  const active = deploymentSecret('PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION') || 'v1';
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(active)) throw new CredentialStorageError();
  const configured = deploymentSecret('PRINTINE_CREDENTIAL_ENCRYPTION_KEY');
  const keys = new Map<string, Buffer>([[active, configured ? decodeKey(configured) : localKey(createLocal)]]);
  const previous = deploymentSecret('PRINTINE_CREDENTIAL_PREVIOUS_KEYS');
  if (previous) {
    try {
      const parsed: unknown = JSON.parse(previous);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length > 5) throw new Error();
      for (const [version, value] of Object.entries(parsed)) {
        if (!/^[A-Za-z0-9_-]{1,32}$/.test(version) || version === active || typeof value !== 'string') throw new Error();
        keys.set(version, decodeKey(value));
      }
    } catch { throw new CredentialStorageError(); }
  }
  return { active, keys };
}
function authenticatedData(context: string, version: string) {
  if (!context || context.length > 1000 || /[\x00-\x1f]/.test(context)) throw new CredentialStorageError();
  return encoder.encode(JSON.stringify({ application: 'printine-storefront', format: 2, context, version }));
}
function unpack(value: string, context: string): Envelope | null {
  if (typeof value !== 'string' || value.length > 100000) throw new CredentialStorageError();
  if (!value.startsWith('{')) return null; // Explicit compatibility for the old authenticated ciphertext format only.
  const parsed = JSON.parse(value) as Envelope;
  if (parsed.v !== 2 || parsed.alg !== 'A256GCM' || parsed.context !== context || typeof parsed.kid !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(parsed.kid) || !/^[A-Za-z0-9_-]{16}$/.test(parsed.iv) || !/^[A-Za-z0-9_-]{22,}$/.test(parsed.ciphertext)) throw new CredentialStorageError();
  return parsed;
}
export async function sealCredential(secret: string, context: string) {
  try {
    if (typeof secret !== 'string' || !secret || Buffer.byteLength(secret) > 64000) throw new CredentialStorageError();
    const ring = keyRing(true), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey('raw', new Uint8Array(ring.keys.get(ring.active)!), 'AES-GCM', false, ['encrypt']);
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: authenticatedData(context, ring.active), tagLength: 128 }, key, encoder.encode(secret));
    const envelope: Envelope = { v: 2, alg: 'A256GCM', kid: ring.active, context, iv: Buffer.from(iv).toString('base64url'), ciphertext: Buffer.from(encrypted).toString('base64url') };
    const serialized = JSON.stringify(envelope);
    if (await openCredential(serialized, context) !== secret) throw new CredentialStorageError();
    return serialized;
  } catch { throw new CredentialStorageError(); }
}
export async function openCredential(value: string, context: string) {
  try {
    const envelope = unpack(value, context), ring = keyRing();
    if (!envelope) {
      const bytes = Buffer.from(value, 'base64'); if (bytes.length < 29) throw new Error();
      for (const raw of ring.keys.values()) {
        try { const key = await crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['decrypt']); return decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), tagLength: 128 }, key, Buffer.concat([bytes.subarray(28), bytes.subarray(12, 28)]))); } catch { /* Try only explicitly retained keys. */ }
      }
      throw new Error();
    }
    const raw = ring.keys.get(envelope.kid); if (!raw) throw new Error();
    const key = await crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['decrypt']);
    return decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(envelope.iv, 'base64url'), additionalData: authenticatedData(context, envelope.kid), tagLength: 128 }, key, Buffer.from(envelope.ciphertext, 'base64url')));
  } catch { throw new CredentialStorageError(); }
}
/** Existing SQLite transactions remain synchronous. This reads the same Web Crypto envelope. */
export function openCredentialSync(value: string, context: string) {
  try {
    const envelope = unpack(value, context), ring = keyRing();
    if (envelope) {
      const key = ring.keys.get(envelope.kid); if (!key) throw new Error();
      const bytes = Buffer.from(envelope.ciphertext, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
      decipher.setAAD(Buffer.from(authenticatedData(context, envelope.kid))); decipher.setAuthTag(bytes.subarray(-16));
      return decoder.decode(Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]));
    }
    const bytes = Buffer.from(value, 'base64'); if (bytes.length < 29) throw new Error();
    for (const key of ring.keys.values()) try { const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12)); decipher.setAuthTag(bytes.subarray(12, 28)); return decoder.decode(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()])); } catch { /* Legacy migration compatibility. */ }
    throw new Error();
  } catch { throw new CredentialStorageError(); }
}
export function credentialNeedsRotation(value: string) { try { const envelope = JSON.parse(value) as Envelope; return envelope.v !== 2 || envelope.kid !== keyRing().active; } catch { return true; } }
export const integrationCredentialContext = (provider: string, clientId = '') => `integration/${provider}/${clientId}`;
export const emailCredentialContext = (config: { provider: string; smtpHost: string; smtpPort: number }) => `email/${config.provider}/${config.smtpHost}/${config.smtpPort}`;
export const printineCredentialContext = (row: { app_id: string; workspace_id: string; environment: string }) => `printine/${row.app_id}/${row.workspace_id}/${row.environment}`;
export const webhookCredentialContext = (row: { app_id: string; environment: string }) => `printine-webhook/${row.app_id}/${row.environment}`;
export const totpCredentialContext = (userId: string) => `payment-totp/${userId}`;
