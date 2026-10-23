import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const DEMO_TOKEN_PREFIX = "demo.";
export const DEMO_SESSION_SECONDS = 60 * 60;
export const DEMO_READ_ONLY_MESSAGE = "This demo is read-only. Changes, uploads, payments and synchronization are disabled.";

// Separate from real admin sessions: this token can never resolve to an admin_users row.
// The purpose string separates this signature from other uses of the deployment secret.
function signingKey() {
  const secret = process.env.PRINTINE_ADMIN_DEMO_SECRET || process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY;
  return secret && Buffer.byteLength(secret) >= 32 ? secret : null;
}

export function adminDemoEnabled() {
  return process.env.PRINTINE_ADMIN_DEMO_ENABLED === "true" && signingKey() !== null;
}

function signature(payload: string) {
  return createHmac("sha256", signingKey()!).update(`printine:admin-demo:v1:${payload}`).digest("base64url");
}

export function createAdminDemoSession() {
  if (!adminDemoEnabled()) throw new Error("Admin demo is disabled.");
  const issuedAt = Math.floor(Date.now() / 1000);
  const payload = `${issuedAt}.${randomBytes(16).toString("base64url")}`;
  return { token: `${DEMO_TOKEN_PREFIX}${payload}.${signature(payload)}`, maxAge: DEMO_SESSION_SECONDS };
}

export function readAdminDemoSession(token: string | undefined) {
  if (!token?.startsWith(DEMO_TOKEN_PREFIX) || token.length > 180 || !adminDemoEnabled()) return null;
  const match = /^demo\.(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const issuedAt = Number(match[1]), now = Math.floor(Date.now() / 1000);
  if (issuedAt > now + 30 || now >= issuedAt + DEMO_SESSION_SECONDS) return null;
  const expected = signature(`${match[1]}.${match[2]}`);
  if (!timingSafeEqual(Buffer.from(match[3]), Buffer.from(expected))) return null;
  return { id: "demo-visitor", name: "Demo visitor", email: "visitor@example.invalid", role: "viewer" as const,
    status: "active" as const, created_at: issuedAt, last_login_at: issuedAt };
}

// Demo identities are accepted by API authentication only inside an approved read.
// An unwrapped future endpoint therefore fails closed, even if it checks only sign-in.
const key = Symbol.for("printine.admin-demo-read");
const shared = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<string> };
export const adminDemoReadContext = shared[key] ??= new AsyncLocalStorage<string>();
