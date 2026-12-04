import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
import { verifyPassword } from "./password";
import { connectionStatus, PrintineApiError, protectCredential, revealCredential } from "./printine";
import { totpCredentialContext } from './credential-crypto';
import { generateTotpSecret, verifyTotp } from "./totp";
import type { AdminRecord } from "./auth";
import { isUnifiedPaymentQuote, paymentQuoteAmount } from "../printine-payments";
import { frozenPaymentMatches, validPaymentQuote } from "./fulfillment-payment-quote";

type Credential = { user_id: string; encrypted_secret: string | null; last_step: number; credential_version: number; recovery_hashes_json: string; pending_encrypted_secret: string | null; pending_expires_at: number | null; pending_session_hash: string | null; updated_at: number };
type Policy = { require_2fa: number; version: number; updated_at: number };
type Factor = "existing" | "totp" | "recovery" | "pending" | "password";
type Proof = { sessionToken?: string; password?: unknown; code?: unknown; recoveryCode?: unknown; passwordRequired: boolean; factor: Factor };
export type PaymentAuthorizationContext = { sessionToken?: string; authorizationToken?: unknown };
const now = () => Math.floor(Date.now() / 1000);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const fail = (message: string, status = 403) => new PrintineApiError(message, status);
const factorMessage = "Verification failed or this code was already used. Check your password and use a new authenticator code.";
function policy(): Policy { return getDb().prepare("SELECT require_2fa,version,updated_at FROM store_payment_security_policy WHERE id=1").get() as Policy | undefined ?? { require_2fa: 0, version: 0, updated_at: 0 }; }
function credential(id: string) { return getDb().prepare("SELECT * FROM admin_payment_security WHERE user_id=?").get(id) as Credential | undefined; }
function hashes(row?: Credential): string[] { const result: unknown = JSON.parse(row?.recovery_hashes_json ?? "[]"); if (!Array.isArray(result) || result.length > 10 || result.some(value => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))) throw fail("Recovery configuration is unavailable. Contact the store administrator.", 503); return result; }
function requireActor(actor: AdminRecord) {
  const user = getDb().prepare("SELECT id,email,role,status,password_hash FROM admin_users WHERE id=?").get(actor.id) as { id: string; email: string; role: string; status: string; password_hash: string } | undefined;
  if (!user || user.status !== "active" || !["owner", "admin"].includes(user.role) || actor.status !== "active" || !["owner", "admin"].includes(actor.role)) throw fail("Owner or admin access required.");
  return user;
}
function sessionHash(actor: AdminRecord, token?: string) {
  if (typeof token !== "string" || token.length < 16 || token.length > 256) throw fail("Sign in again before changing payment security.", 401);
  const hash = digest(token);
  if (!getDb().prepare("SELECT 1 FROM admin_sessions WHERE token_hash=? AND user_id=? AND expires_at>?").get(hash, actor.id, now())) throw fail("Sign in again before changing payment security.", 401);
  return hash;
}
function encryptedSecret(actor: AdminRecord, secret: string) { return protectCredential(JSON.stringify({ purpose: "printine-payment-totp-v1", userId: actor.id, secret }), totpCredentialContext(actor.id)); }
function decryptedSecret(actor: AdminRecord, encrypted: string) {
  try { const value = JSON.parse(revealCredential(encrypted, totpCredentialContext(actor.id))); if (value.purpose !== "printine-payment-totp-v1" || value.userId !== actor.id || typeof value.secret !== "string") throw Error(); return value.secret as string; }
  catch { throw fail("Authenticator configuration is unavailable. Contact the store administrator.", 503); }
}
function event(actor: AdminRecord, action: string) { getDb().prepare("INSERT INTO admin_security_events(id,user_id,action,created_at) VALUES(?,?,?,?)").run(randomUUID(), actor.id, action, now()); }
function failedAttempt(id: string) {
  const db = getDb(), at = now();
  const row = db.prepare("SELECT window_start,failures FROM admin_security_attempts WHERE user_id=?").get(id) as { window_start: number; failures: number } | undefined;
  const recent = Boolean(row && at - row.window_start < 300), count = recent ? row!.failures + 1 : 1;
  db.prepare("INSERT INTO admin_security_attempts(user_id,window_start,failures,blocked_until) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET window_start=excluded.window_start,failures=excluded.failures,blocked_until=excluded.blocked_until").run(id, recent ? row!.window_start : at, count, count >= 5 ? at + 300 : 0);
}
function runVerification<T>(actor: AdminRecord, proof: Proof, action: (value: { row?: Credential; session: string; step?: number; email: string }) => T): T {
  const db = getDb();
  const result = databaseTransaction(db, (): { value: T } | { failure: string; status: number } => {
    const user = requireActor(actor), session = sessionHash(actor, proof.sessionToken);
    const attempts = db.prepare("SELECT blocked_until FROM admin_security_attempts WHERE user_id=?").get(actor.id) as { blocked_until: number } | undefined;
    if (attempts && attempts.blocked_until > now()) throw fail("Too many verification attempts. Try again in five minutes.", 429);
    const reject = () => { failedAttempt(actor.id); return { failure: proof.factor === "password" ? "Password verification failed. Check your account password and try again." : factorMessage, status: 403 }; };
    if (proof.passwordRequired && (typeof proof.password !== "string" || !proof.password || proof.password.length > 128 || !verifyPassword(proof.password, user.password_hash))) return reject();
    const row = credential(actor.id); let step: number | undefined;
    if (proof.factor === "pending") {
      if (!row?.pending_encrypted_secret || !row.pending_expires_at || row.pending_expires_at <= now() || row.pending_session_hash !== session) throw fail("Authenticator setup expired or belongs to another session. Restart setup.", 409);
      const match = verifyTotp(decryptedSecret(actor, row.pending_encrypted_secret), proof.code);
      if (match === null) return reject(); step = match;
    } else if (proof.factor === "recovery") {
      const normalized = typeof proof.recoveryCode === "string" && proof.recoveryCode.length <= 80 ? proof.recoveryCode.replace(/[\s-]/g, "").toUpperCase() : "";
      const saved = hashes(row), supplied = digest(`printine-recovery-v1:${actor.id}:${normalized}`);
      let match = -1;
      for (let index = 0; index < saved.length; index++) if (timingSafeEqual(Buffer.from(saved[index], "hex"), Buffer.from(supplied, "hex"))) match = index;
      if (!/^[A-F0-9]{32}$/.test(normalized) || match < 0 || !row?.encrypted_secret) return reject();
      db.prepare("UPDATE admin_payment_security SET recovery_hashes_json=? WHERE user_id=?").run(JSON.stringify(saved.filter((_, index) => index !== match)), actor.id);
    } else if (proof.factor === "totp" || proof.factor === "existing" && row?.encrypted_secret) {
      if (!row?.encrypted_secret) throw fail("Set up an authenticator in Settings → Security before verifying payments.", 409);
      const match = verifyTotp(decryptedSecret(actor, row.encrypted_secret), proof.code, { lastStep: row.last_step });
      if (match === null) return reject(); step = match;
      const update = db.prepare("UPDATE admin_payment_security SET last_step=?,updated_at=? WHERE user_id=? AND last_step=? AND credential_version=?").run(match, now(), actor.id, row.last_step, row.credential_version);
      if (Number(update.changes) !== 1) return reject();
    }
    const value = action({ row, session, step, email: user.email });
    // Knowing the account password must not reset failed payment-authenticator attempts.
    if (proof.factor !== "password") db.prepare("DELETE FROM admin_security_attempts WHERE user_id=?").run(actor.id);
    return { value };
  });
  if ("failure" in result) throw fail(result.failure, result.status);
  return result.value;
}
export function paymentProtectionStatus(actor: AdminRecord) { return { required: policy().require_2fa === 1, enrolled: Boolean(credential(actor.id)?.encrypted_secret) }; }
export function paymentSecurityStatus(actor: AdminRecord) {
  requireActor(actor); const state = policy(), row = credential(actor.id);
  return { protectionRequired: state.require_2fa === 1, policyVersion: state.version, authenticatorEnabled: Boolean(row?.encrypted_secret), recoveryCodesRemaining: hashes(row).length, pendingSetup: Boolean(row?.pending_encrypted_secret && row.pending_expires_at && row.pending_expires_at > now()), updatedAt: row?.updated_at ?? null };
}
function pendingEnrollment(actor: AdminRecord, email: string, session: string, secret: string, encrypted: string) {
  const expiresAt = now() + 600, db = getDb();
  db.prepare("INSERT INTO admin_payment_security(user_id,pending_encrypted_secret,pending_expires_at,pending_session_hash,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET pending_encrypted_secret=excluded.pending_encrypted_secret,pending_expires_at=excluded.pending_expires_at,pending_session_hash=excluded.pending_session_hash,updated_at=excluded.updated_at").run(actor.id, encrypted, expiresAt, session, now());
  const issuer = "Printine Demo Store", label = `${issuer}:${email}`;
  return { secret, otpAuthUri: `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`, expiresAt };
}
function recoveryCodes(actor: AdminRecord) {
  const codes = Array.from({ length: 10 }, () => randomBytes(16).toString("hex").toUpperCase().match(/.{8}/g)!.join("-"));
  const saved = codes.map(code => digest(`printine-recovery-v1:${actor.id}:${code.replaceAll("-", "")}`));
  getDb().prepare("UPDATE admin_payment_security SET recovery_hashes_json=? WHERE user_id=?").run(JSON.stringify(saved), actor.id);
  return codes;
}
export async function startAuthenticatorEnrollment(actor: AdminRecord, sessionToken: string | undefined, password: unknown, code?: unknown) {
  const secret = generateTotpSecret(), encrypted = await encryptedSecret(actor, secret);
  return runVerification(actor, { sessionToken, password, code, passwordRequired: true, factor: "existing" }, ({ email, session }) => { const setup = pendingEnrollment(actor, email, session, secret, encrypted); event(actor, "authenticator_setup_started"); return setup; });
}
export function confirmAuthenticatorEnrollment(actor: AdminRecord, sessionToken: string | undefined, code: unknown) {
  return runVerification(actor, { sessionToken, code, passwordRequired: false, factor: "pending" }, ({ row, step }) => {
    const db = getDb(); db.prepare("UPDATE admin_payment_security SET encrypted_secret=pending_encrypted_secret,last_step=?,credential_version=credential_version+1,pending_encrypted_secret=NULL,pending_expires_at=NULL,pending_session_hash=NULL,updated_at=? WHERE user_id=?").run(step!, now(), actor.id);
    db.prepare("DELETE FROM admin_payment_authorizations WHERE user_id=?").run(actor.id);db.prepare("DELETE FROM admin_credential_authorizations WHERE user_id=?").run(actor.id);
    const codes = recoveryCodes(actor); event(actor, row?.encrypted_secret ? "authenticator_replaced" : "authenticator_enrolled");
    return { status: paymentSecurityStatus(actor), recoveryCodes: codes };
  });
}
export function setPaymentProtection(actor: AdminRecord, sessionToken: string | undefined, password: unknown, code: unknown, enabled: unknown, expectedVersion: unknown) {
  if (typeof enabled !== "boolean" || !Number.isSafeInteger(expectedVersion) || Number(expectedVersion) < 0) throw fail("Choose valid payment protection settings.", 400);
  return runVerification(actor, { sessionToken, password, code, passwordRequired: true, factor: "totp" }, () => {
    const current = policy(); if (current.version !== expectedVersion) throw fail("Payment security changed. Reload the settings before saving.", 409);
    const db = getDb(); db.prepare("INSERT INTO store_payment_security_policy(id,require_2fa,version,updated_at,updated_by) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET require_2fa=excluded.require_2fa,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by").run(enabled ? 1 : 0, current.version + 1, now(), actor.id);
    db.prepare("DELETE FROM admin_payment_authorizations").run(); event(actor, enabled ? "payment_protection_enabled" : "payment_protection_disabled"); return { status: paymentSecurityStatus(actor) };
  });
}
export function regenerateRecoveryCodes(actor: AdminRecord, sessionToken: string | undefined, password: unknown, code: unknown) {
  return runVerification(actor, { sessionToken, password, code, passwordRequired: true, factor: "totp" }, () => { const codes = recoveryCodes(actor); event(actor, "recovery_codes_regenerated"); return { status: paymentSecurityStatus(actor), recoveryCodes: codes }; });
}
export async function startAuthenticatorRecovery(actor: AdminRecord, sessionToken: string | undefined, password: unknown, recoveryCode: unknown) {
  const secret = generateTotpSecret(), encrypted = await encryptedSecret(actor, secret);
  return runVerification(actor, { sessionToken, password, recoveryCode, passwordRequired: true, factor: "recovery" }, ({ email, session }) => {
    const setup = pendingEnrollment(actor, email, session, secret, encrypted); getDb().prepare("DELETE FROM admin_payment_authorizations WHERE user_id=?").run(actor.id);getDb().prepare("DELETE FROM admin_credential_authorizations WHERE user_id=?").run(actor.id); event(actor, "authenticator_recovery_started"); return setup;
  });
}
export function removeAuthenticator(actor: AdminRecord, sessionToken: string | undefined, password: unknown, code: unknown) {
  return runVerification(actor, { sessionToken, password, code, passwordRequired: true, factor: "totp" }, () => {
    if (policy().require_2fa) throw fail("Disable mandatory payment protection before removing your authenticator. Recovery can replace a lost authenticator while protection stays enabled.", 409);
    const db = getDb(); db.prepare("DELETE FROM admin_payment_authorizations WHERE user_id=?").run(actor.id);db.prepare("DELETE FROM admin_credential_authorizations WHERE user_id=?").run(actor.id); db.prepare("DELETE FROM admin_payment_security WHERE user_id=?").run(actor.id); event(actor, "authenticator_removed"); return { status: paymentSecurityStatus(actor) };
  });
}
type Binding = { id: string; request_id: string; payload_json: string; quote_json: string; state: string; order_id: string; fulfillment_order_id: string; printine_order_id: string; app_id: string; environment: string; amount_minor: number; currency: string; request_key: string; quote_id: string; quote_version: number; order_version: number };
function binding(intentId: string) {
  const row = getDb().prepare("SELECT i.id,i.request_id,i.payload_json,i.quote_json,i.state,i.amount_minor,i.currency,i.request_key,i.quote_id,i.quote_version,i.order_version,r.order_id,r.fulfillment_order_id,r.printine_order_id,r.app_id,r.environment FROM printine_payment_intents i JOIN printine_order_requests r ON r.id=i.request_id WHERE i.id=?").get(intentId) as Binding | undefined;
  if (!row) throw fail("Reviewed payment not found. Reload its quote.", 404);
  const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
  const quote: unknown = JSON.parse(row.quote_json);
  if (!validPaymentQuote(quote) || !frozenPaymentMatches(quote, payload, row.order_version) || paymentQuoteAmount(quote) !== row.amount_minor || quote.currency !== row.currency || payload.request_key !== row.request_key || quote.quote_id !== row.quote_id || quote.quote_version !== row.quote_version) throw fail("The frozen payment changed. Review its quote again.", 409);
  if (isUnifiedPaymentQuote(quote) && quote.order_id !== row.printine_order_id) throw fail("The frozen quote belongs to another fulfillment order. Review it again.", 409);
  const connection = connectionStatus();
  if (connection.appId !== row.app_id || connection.environment !== row.environment || row.environment !== "development" || !connection.scopes?.includes("orders:write")) throw fail("Reconnect the authorized Sandbox App for this payment.", 409);
  const bindingHash = digest(JSON.stringify(["manual_fulfillment_payment", row.id, row.request_id, row.order_id, row.fulfillment_order_id, row.printine_order_id, row.app_id, row.environment, connection.workspaceId ?? "", row.currency, row.amount_minor, row.payload_json]));
  return { row, bindingHash };
}
export function authorizePrintinePayments(actor: AdminRecord, sessionToken: string | undefined, intentIds: unknown, code: unknown) {
  if (!Array.isArray(intentIds) || !intentIds.length || intentIds.length > 100 || new Set(intentIds).size !== intentIds.length || intentIds.some(id => typeof id !== "string" || !/^pay_[a-f0-9-]{36}$/.test(id))) throw fail("Select up to 100 reviewed payments.", 400);
  return runVerification(actor, { sessionToken, code, passwordRequired: false, factor: "totp" }, ({ row: factor, session }) => {
    const state = policy(); if (!state.require_2fa) throw fail("Mandatory payment verification is not enabled.", 409);
    const db = getDb(), expiresAt = now() + 180; db.prepare("DELETE FROM admin_payment_authorizations WHERE expires_at<?").run(now() - 86400);
    const authorizations = (intentIds as string[]).map(intentId => {
      const { row, bindingHash } = binding(intentId), token = randomBytes(32).toString("base64url");
      db.prepare("INSERT INTO admin_payment_authorizations(token_hash,user_id,session_hash,intent_id,binding_hash,order_id,fulfillment_order_id,amount_minor,currency,action,policy_version,credential_version,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,'manual_fulfillment_payment',?,?,?,?)").run(digest(token), actor.id, session, intentId, bindingHash, row.order_id, row.fulfillment_order_id, row.amount_minor, row.currency, state.version, factor!.credential_version, expiresAt, now());
      return { intentId, token, expiresAt };
    });
    event(actor, "payment_authorizations_issued"); return { authorizations, expiresAt };
  });
}
/** Consume a proof and freeze the execution transition atomically before any upstream call. */
export function beginAuthorizedPayment(actor: AdminRecord, intentId: string, context: PaymentAuthorizationContext, expectedPayload: string, expectedRequestId: string) {
  const db = getDb();
  return databaseTransaction(db, () => {
    const latest = db.prepare("SELECT state,payload_json,request_id FROM printine_payment_intents WHERE id=?").get(intentId) as { state: string; payload_json: string; request_id: string } | undefined;
    if (!latest) throw fail("Reviewed payment not found.", 404);
    if (latest.state === "succeeded") return false;
    if (latest.payload_json !== expectedPayload || latest.request_id !== expectedRequestId) throw fail("The reviewed payment changed. Review it again.", 409);
    const state = policy();
    if (state.require_2fa) {
      requireActor(actor); const session = sessionHash(actor, context.sessionToken), factor = credential(actor.id), token = context.authorizationToken;
      if (!factor?.encrypted_secret || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw fail("Payment verification is required. Enter a new authenticator code before confirming this payment.");
      const grant = db.prepare("SELECT binding_hash,policy_version,credential_version,expires_at,consumed_at FROM admin_payment_authorizations WHERE token_hash=? AND user_id=? AND session_hash=? AND intent_id=? AND action='manual_fulfillment_payment'").get(digest(token), actor.id, session, intentId) as { binding_hash: string; policy_version: number; credential_version: number; expires_at: number; consumed_at: number | null } | undefined;
      if (!grant || grant.consumed_at !== null || grant.expires_at <= now() || grant.policy_version !== state.version || grant.credential_version !== factor.credential_version || grant.binding_hash !== binding(intentId).bindingHash) throw fail("Payment verification expired, was already used, or no longer matches this order. Verify the reviewed payment again.");
      const updated = db.prepare("UPDATE admin_payment_authorizations SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL AND expires_at>?").run(now(), digest(token), now());
      if (Number(updated.changes) !== 1) throw fail("This payment authorization was already used. Verify again.");
    }
    db.prepare("UPDATE printine_payment_intents SET state='pending',actor_id=?,actor_name=?,last_error=NULL,updated_at=unixepoch('now') WHERE id=? AND state<>'succeeded'").run(actor.id, actor.name, intentId);
    return true;
  });
}

/** Shared step-up verification; it never issues or consumes a payment authorization. */
export function verifyCredentialChange(actor: AdminRecord, sessionToken: string | undefined, password: unknown, code: unknown) {
  return runVerification(actor, { sessionToken, password, code, passwordRequired: true, factor: 'existing' }, ({ session }) => ({ session }));
}

/** Ordinary provider settings use password step-up; payment TOTP is a separate authorization. */
export function verifyCredentialPassword(actor: AdminRecord, sessionToken: string | undefined, password: unknown) {
  return runVerification(actor, { sessionToken, password, passwordRequired: true, factor: 'password' }, ({ session }) => ({ session }));
}
