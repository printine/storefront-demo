import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const configured = process.env.PRINTINE_DB_PATH || "data/printine.sqlite";
const path = isAbsolute(configured) ? configured : resolve(process.cwd(), configured);
mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path, { timeout: 5000 });
chmodSync(path, 0o600);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
db.exec(readFileSync(join(process.cwd(), "db/schema.sql"), "utf8"));

const owner = db.prepare("SELECT id, email FROM admin_users WHERE role = 'owner' AND status = 'active' LIMIT 1").get();
const reset = process.argv.includes("--reset-password");

if (owner && !reset) {
  console.log(`Admin already initialized: ${owner.email}`);
  console.log("Run pnpm admin:init -- --reset-password to generate a new owner password.");
  db.close();
  process.exit(0);
}
if (!owner && reset) {
  console.error("No active owner exists to reset. Run pnpm admin:init first.");
  db.close();
  process.exit(1);
}

const password = randomBytes(24).toString("base64url");
const salt = randomBytes(16);
const passwordHash = `scrypt:${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
const now = Math.floor(Date.now() / 1000);

if (owner) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?").run(passwordHash, now, owner.id);
    db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(owner.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  console.log(`Password reset for ${owner.email}. All existing sessions were revoked.`);
} else {
  const email = (process.env.PRINTINE_ADMIN_EMAIL || "owner@canvas.local").trim().toLowerCase();
  const name = (process.env.PRINTINE_ADMIN_NAME || "Store Owner").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) {
    throw new Error("PRINTINE_ADMIN_EMAIL and PRINTINE_ADMIN_NAME must be valid.");
  }
  db.prepare("INSERT INTO admin_users (id, name, email, password_hash, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'owner', 'active', ?, ?)")
    .run(randomUUID(), name, email, passwordHash, now, now);
  console.log(`Admin owner created: ${email}`);
}

console.log(`Temporary password (shown once): ${password}`);
console.log("Sign in at /admin/login and change it from Profile.");
db.close();
