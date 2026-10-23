import { adminRoute } from "@/lib/server/admin-route";
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/server/db";
import { hashPassword, validatePassword } from "@/lib/server/password";
import { bodyObject, cleanEmail, cleanText, error, json, validMutation } from "@/lib/server/http";
import { databaseTransaction } from "@/lib/server/database-transaction";

/** One-time cloud installation. The deployment script removes the token afterward. */
async function handlePOST(request: NextRequest) {
  const expected = process.env.PRINTINE_BOOTSTRAP_TOKEN;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!expected || !supplied || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) return error("Not found.", 404);
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  const email = cleanEmail(body?.email), name = cleanText(body?.name);
  if (!email || !name || !validatePassword(body?.password)) return error("Invalid owner details.");
  const password = body.password;
  const db = getDb();
  const created = databaseTransaction(db, () => {
    if (db.prepare("SELECT 1 FROM admin_users LIMIT 1").get()) return false;
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at)
      VALUES(?,?,?,?,'owner','active',?,?)`).run(randomUUID(), name, email, hashPassword(password), now, now);
    return true;
  });
  return created ? json({ created: true }, 201) : error("Owner already initialized.", 409);
}

export const POST = adminRoute(handlePOST);
