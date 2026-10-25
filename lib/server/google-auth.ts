import { deploymentSecret } from './credential-bindings';
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { databaseTransaction } from "./database-transaction";
import { getDb } from "./db";
import { publicOrigin, readIntegration, saveIntegration, secretHint } from "./integrations";
import { protectCredential, revealCredential } from "./printine";

type GoogleConfig = { clientId: string };
type GoogleSecrets = { clientSecret: string };
type OAuthState = { state: string; verifier: string; nonce: string; returnTo: string; exp: number };
type IdTokenClaims = { iss?: string; aud?: string; exp?: number; nonce?: string; sub?: string; email?: string; email_verified?: boolean; given_name?: string; family_name?: string; name?: string };

export const GOOGLE_STATE_COOKIE = "printine_google_oauth";
export const GOOGLE_CALLBACK_PATH = "/api/store/account/google/callback";
const STATE_TTL = 10 * 60;

export class GoogleAuthError extends Error {
  constructor(public code: "unavailable" | "denied" | "state" | "exchange" | "email" | "disabled", message: string) { super(message); }
}

export function googleRedirectUri(requestOrigin: string) {
  return `${publicOrigin(requestOrigin)}${GOOGLE_CALLBACK_PATH}`;
}

function settings() {
  const saved = readIntegration<GoogleConfig, GoogleSecrets>("google");
  const managedId=deploymentSecret('GOOGLE_CLIENT_ID');if(managedId)saved.config={...saved.config,clientId:managedId};
  const ready = Boolean(saved.config.clientId && saved.secrets.clientSecret);
  return { ...saved, ready, active: saved.enabled && ready };
}

export function googleSignInEnabled() {
  try { return settings().active; } catch { return false; }
}

export function googleSettingsStatus(requestOrigin: string) {
  const saved = settings();
  return { enabled: saved.enabled, ready: saved.ready, clientId: saved.config.clientId ?? "", clientSecretHint: saved.sources.clientSecret === "worker" ? null : secretHint(saved.secrets.clientSecret), credentialSources: saved.sources, configured: Boolean(saved.secrets.clientSecret), clientIdManaged: Boolean(deploymentSecret('GOOGLE_CLIENT_ID')), redirectUri: googleRedirectUri(requestOrigin), updatedAt: saved.updatedAt };
}

export async function saveGoogleSettings(input: { enabled: boolean; clientId: string; clientSecret?: string; removeSecrets?: string[] }, actorId: string, requestOrigin: string) {
  const clientId = input.clientId.trim();
  if (clientId && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new GoogleAuthError("unavailable", "Enter the OAuth client ID ending in .apps.googleusercontent.com.");
  const clientSecret = input.clientSecret?.trim();
  if (clientSecret && (clientSecret.length < 10 || clientSecret.length > 200 || /\s/.test(clientSecret))) throw new GoogleAuthError("unavailable", "Enter a valid OAuth client secret.");
  const current = settings();
  if(deploymentSecret('GOOGLE_CLIENT_ID')&&clientId!==deploymentSecret('GOOGLE_CLIENT_ID'))throw new GoogleAuthError('unavailable','This OAuth client ID is deployment managed. Update it through deployment configuration.');
  if (input.enabled && !(clientId && (clientSecret || (!input.removeSecrets?.includes("clientSecret") && current.secrets.clientSecret)))) throw new GoogleAuthError("unavailable", "Add a client ID and client secret before enabling Google sign-in.");
  await saveIntegration<GoogleConfig, GoogleSecrets>("google", { enabled: input.enabled, config: { clientId }, secrets: clientSecret ? { clientSecret } : {}, removeSecrets: input.removeSecrets }, actorId);
  return googleSettingsStatus(requestOrigin);
}

const base64url = (bytes: Buffer) => bytes.toString("base64url");

export function safeReturnTo(value: string | null) {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") && value.length <= 300 ? value : "/account";
}

export async function beginGoogleSignIn(requestOrigin: string, returnTo: string) {
  const saved = settings();
  if (!saved.active) throw new GoogleAuthError("unavailable", "Google sign-in is not available.");
  const state: OAuthState = { state: base64url(randomBytes(24)), verifier: base64url(randomBytes(32)), nonce: base64url(randomBytes(24)), returnTo, exp: Math.floor(Date.now() / 1000) + STATE_TTL };
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: saved.config.clientId!, redirect_uri: googleRedirectUri(requestOrigin), response_type: "code", scope: "openid email profile",
    state: state.state, nonce: state.nonce, code_challenge: base64url(createHash("sha256").update(state.verifier).digest()), code_challenge_method: "S256", prompt: "select_account",
  }).toString();
  return { url: url.toString(), cookie: await protectCredential(JSON.stringify(state), "google-oauth-state"), maxAge: STATE_TTL };
}

function readState(cookie: string | undefined, returnedState: string | null): OAuthState {
  if (!cookie || !returnedState) throw new GoogleAuthError("state", "Your sign-in session expired. Try again.");
  let state: OAuthState;
  try { state = JSON.parse(revealCredential(cookie, "google-oauth-state")) as OAuthState; } catch { throw new GoogleAuthError("state", "Your sign-in session expired. Try again."); }
  if (state.exp < Date.now() / 1000 || state.state !== returnedState) throw new GoogleAuthError("state", "Your sign-in session expired. Try again.");
  return state;
}

// The ID token comes straight from Google's token endpoint over TLS, so per OIDC Core 3.1.3.7 the claims are validated without a JWKS signature check.
function claimsFrom(idToken: string, clientId: string, nonce: string): IdTokenClaims {
  const payload = idToken.split(".")[1];
  if (!payload) throw new GoogleAuthError("exchange", "Google returned an invalid sign-in response.");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as IdTokenClaims;
  if (!["https://accounts.google.com", "accounts.google.com"].includes(claims.iss ?? "") || claims.aud !== clientId ||
    !claims.exp || claims.exp < Date.now() / 1000 || claims.nonce !== nonce || !claims.sub) {
    throw new GoogleAuthError("exchange", "Google returned an invalid sign-in response.");
  }
  return claims;
}

export type GoogleSignInResult = { customerId: string; returnTo: string; outcome: "signed_in" | "created" | "linked" | "linked_password_removed" };

export async function completeGoogleSignIn(requestOrigin: string, params: URLSearchParams, stateCookie: string | undefined): Promise<GoogleSignInResult> {
  const state = readState(stateCookie, params.get("state"));
  if (params.get("error")) throw new GoogleAuthError("denied", "Google sign-in was cancelled.");
  const code = params.get("code");
  const saved = settings();
  if (!saved.active) throw new GoogleAuthError("unavailable", "Google sign-in is not available.");
  if (!code) throw new GoogleAuthError("exchange", "Google did not return a sign-in code.");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: saved.config.clientId!, client_secret: saved.secrets.clientSecret!, redirect_uri: googleRedirectUri(requestOrigin), grant_type: "authorization_code", code_verifier: state.verifier }),
  });
  const token = await response.json().catch(() => ({})) as { id_token?: string };
  if (!response.ok || !token.id_token) throw new GoogleAuthError("exchange", "Google sign-in could not be completed. Try again.");
  const claims = claimsFrom(token.id_token, saved.config.clientId!, state.nonce);
  const email = claims.email?.trim().toLowerCase();
  if (!email || claims.email_verified !== true) throw new GoogleAuthError("email", "Your Google account needs a verified email address.");

  const db = getDb();
  const timestamp = Math.floor(Date.now() / 1000);
  return databaseTransaction(db, (): GoogleSignInResult => {
    const linked = db.prepare(`SELECT c.id, c.status FROM customer_identities i JOIN customers c ON c.id = i.customer_id
      WHERE i.provider = 'google' AND i.subject = ?`).get(claims.sub!) as { id: string; status: string } | undefined;
    if (linked) {
      if (linked.status !== "active") throw new GoogleAuthError("disabled", "This account is unavailable.");
      db.prepare("UPDATE customer_identities SET email = ?, last_login_at = ? WHERE provider = 'google' AND subject = ?").run(email, timestamp, claims.sub!);
      db.prepare("UPDATE customers SET last_login_at = ? WHERE id = ?").run(timestamp, linked.id);
      return { customerId: linked.id, returnTo: state.returnTo, outcome: "signed_in" };
    }
    const existing = db.prepare("SELECT id, status, password_hash FROM customers WHERE email = ?").get(email) as { id: string; status: string; password_hash: string | null } | undefined;
    if (existing) {
      if (existing.status !== "active") throw new GoogleAuthError("disabled", "This account is unavailable.");
      if (db.prepare("SELECT 1 FROM customer_identities WHERE provider = 'google' AND customer_id = ?").get(existing.id)) {
        throw new GoogleAuthError("email", "This account is already linked to a different Google account.");
      }
      // Store emails are never verified, so whoever set an existing password may not own this inbox.
      // Google has verified it: drop the unproven password and every session created with it.
      if (existing.password_hash) {
        db.prepare("UPDATE customers SET password_hash = NULL, updated_at = ? WHERE id = ?").run(timestamp, existing.id);
        db.prepare("DELETE FROM customer_sessions WHERE customer_id = ?").run(existing.id);
      }
      db.prepare("INSERT INTO customer_identities (provider, subject, customer_id, email, created_at, last_login_at) VALUES ('google', ?, ?, ?, ?, ?)")
        .run(claims.sub!, existing.id, email, timestamp, timestamp);
      db.prepare("UPDATE customers SET last_login_at = ? WHERE id = ?").run(timestamp, existing.id);
      return { customerId: existing.id, returnTo: state.returnTo, outcome: existing.password_hash ? "linked_password_removed" : "linked" };
    }
    const id = randomUUID();
    const [fallbackFirst, ...rest] = (claims.name?.trim() || email.split("@")[0]).split(/\s+/);
    const firstName = (claims.given_name?.trim() || fallbackFirst).slice(0, 120);
    const lastName = (claims.family_name?.trim() || rest.join(" ") || "-").slice(0, 120);
    db.prepare("INSERT INTO customers (id, first_name, last_name, email, password_hash, created_at, updated_at, last_login_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)")
      .run(id, firstName, lastName, email, timestamp, timestamp, timestamp);
    db.prepare("INSERT INTO customer_identities (provider, subject, customer_id, email, created_at, last_login_at) VALUES ('google', ?, ?, ?, ?, ?)")
      .run(claims.sub!, id, email, timestamp, timestamp);
    return { customerId: id, returnTo: state.returnTo, outcome: "created" };
  });
}

export function customerSignInMethods(customerId: string) {
  const row = getDb().prepare(`SELECT password_hash IS NOT NULL AS has_password,
    EXISTS (SELECT 1 FROM customer_identities WHERE customer_id = customers.id AND provider = 'google') AS google
    FROM customers WHERE id = ?`).get(customerId) as { has_password: number; google: number } | undefined;
  return { hasPassword: row?.has_password === 1, googleLinked: row?.google === 1 };
}
