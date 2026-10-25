import { createHash, randomBytes } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { getDb } from './db';
import { adminFromRequest, ADMIN_COOKIE } from './auth';
import { paymentProtectionStatus, verifyCredentialChange } from './payment-security';
import { validMutation } from './http';
import { boundedJson } from './bounded-json';
import { databaseTransaction } from './database-transaction';

export const CREDENTIAL_SCOPES = ['printine', 'google', 'stripe', 'email', 'printine-webhook', 'turnstile', 'storage'] as const;
export type CredentialScope = typeof CREDENTIAL_SCOPES[number];
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const now = () => Math.floor(Date.now() / 1000);
const routes: Record<string, CredentialScope> = {
  '/api/admin/printine/connection': 'printine', '/api/admin/settings/google': 'google',
  '/api/admin/settings/stripe': 'stripe', '/api/admin/settings/email': 'email',
  '/api/admin/printine/webhooks': 'printine-webhook', '/api/admin/printine/fulfillment': 'printine-webhook',
  '/api/admin/settings/turnstile': 'turnstile',
  '/api/admin/settings/credentials/migrate': 'storage',
};
export function credentialMutationScope(request: NextRequest) {
  return ['POST', 'PUT', 'DELETE'].includes(request.method) ? routes[request.nextUrl.pathname.replace(/\/$/, '')] : undefined;
}
export async function guardCredentialMutation(request: NextRequest, scope: CredentialScope): Promise<Response | null> {
  const response = (message: string, status: number) => Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!validMutation(request)) return response('Invalid request.', 403);
  const actor = adminFromRequest(request); if (!actor) return response('Sign in required.', 401);
  if (!['owner', 'admin'].includes(actor.role) || scope === 'storage' && actor.role !== 'owner') return response('Owner or admin access required.', 403);
  if (request.method !== 'DELETE') {
    let body: Record<string, unknown>;
    try { body = await boundedJson(request.clone(), 16384); } catch (cause) { return response(cause instanceof Error && 'status' in cause && cause.status === 413 ? 'Request is too large.' : 'Invalid JSON request.', cause instanceof Error && 'status' in cause && cause.status === 413 ? 413 : 400); }
    if (scope === 'printine' && body.action === 'verify') return null;
    // Preference-only email updates retain the normal lightweight save flow.
    if (scope === 'email' && !body.smtpPassword && !body.smtpUsername && !body.resendKey && !body.removeSecrets) {
      const row = getDb().prepare('SELECT config_json FROM store_email_settings WHERE id=1').get() as { config_json: string } | undefined;
      const old = row ? JSON.parse(row.config_json) as Record<string, unknown> : {};
      const config = body.config as Record<string, unknown> | undefined;
      if (config && ['provider', 'smtpHost', 'smtpPort', 'fromEmail', 'replyTo'].every(field => old[field] === config[field])) return null;
    }
  }
  const token = request.headers.get('x-printine-credential-authorization') ?? '', session = request.cookies.get(ADMIN_COOKIE)?.value ?? '';
  if (/^[A-Za-z0-9_-]{43}$/.test(token) && session) {
    const used = databaseTransaction(getDb(), () => getDb().prepare(`UPDATE admin_credential_authorizations SET consumed_at=? WHERE token_hash=? AND user_id=? AND session_hash=? AND scope=? AND expires_at>? AND consumed_at IS NULL`).run(now(), digest(token), actor.id, digest(session), scope, now()));
    if (Number(used.changes) === 1) {
      getDb().prepare('INSERT INTO admin_security_events(id,user_id,action,created_at) VALUES(?,?,?,?)').run(crypto.randomUUID(), actor.id, 'credential_change_authorized:' + scope, now());
      return null;
    }
  }
  return Response.json({ error: 'Verify your identity before changing stored credentials.', code: 'CREDENTIAL_REAUTH_REQUIRED', scope, requiresTotp: paymentProtectionStatus(actor).enrolled }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
}
export function authorizeCredentialChange(request: NextRequest, body: Record<string, unknown>) {
  const actor = adminFromRequest(request);
  if (!actor || !['owner', 'admin'].includes(actor.role)) throw Object.assign(new Error('Owner or admin access required.'), { status: 403 });
  if (!CREDENTIAL_SCOPES.includes(body.scope as CredentialScope) || Object.keys(body).some(key => !['scope', 'password', 'code'].includes(key)) || body.scope === 'storage' && actor.role !== 'owner') throw Object.assign(new Error('Choose an authorized credential operation.'), { status: 403 });
  const verified = verifyCredentialChange(actor, request.cookies.get(ADMIN_COOKIE)?.value, body.password, body.code);
  const token = randomBytes(32).toString('base64url'), expiresAt = now() + 180;
  databaseTransaction(getDb(), () => {
    getDb().prepare('DELETE FROM admin_credential_authorizations WHERE expires_at<=? OR (user_id=? AND scope=?)').run(now(), actor.id, String(body.scope));
    getDb().prepare('INSERT INTO admin_credential_authorizations(token_hash,user_id,session_hash,scope,expires_at,created_at) VALUES(?,?,?,?,?,?)').run(digest(token), actor.id, verified.session, String(body.scope), expiresAt, now());
  });
  return { authorization: token, expiresAt };
}
