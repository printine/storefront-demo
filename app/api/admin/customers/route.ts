import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest, publicCustomer, type CustomerRecord } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const query = request.nextUrl.searchParams.get("q")?.trim().slice(0, 120) ?? "";
  const rows = query
    ? getDb().prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at FROM customers WHERE first_name LIKE ? OR last_name LIKE ? OR email LIKE ? OR phone LIKE ? ORDER BY created_at DESC LIMIT 200")
      .all(...Array(4).fill(`%${query}%`)) as CustomerRecord[]
    : getDb().prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at FROM customers ORDER BY created_at DESC LIMIT 200").all() as CustomerRecord[];
  return json({ customers: rows.map(publicCustomer) });
}

export const GET = adminRoute(handleGET);
