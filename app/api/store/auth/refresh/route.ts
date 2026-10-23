import type { NextRequest } from "next/server";
import { publicCustomer } from "@/lib/server/auth";
import { refreshAppSession } from "@/lib/server/app-tokens";
import { appAuthBody, appAuthJson } from "@/lib/server/app-auth-http";
import { validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return appAuthJson({ error: "Invalid request." }, 403);
  const body = await appAuthBody(request);
  if (typeof body?.refreshToken !== "string") return appAuthJson({ error: "Provide a refresh token." }, 400);
  const refreshed = refreshAppSession(body.refreshToken);
  if (!refreshed) return appAuthJson({ error: "Invalid or expired refresh token. Sign in again." }, 401);
  return appAuthJson({ ...refreshed.tokens, customer: publicCustomer(refreshed.customer) });
}
