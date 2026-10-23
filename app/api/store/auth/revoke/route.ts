import type { NextRequest } from "next/server";
import { revokeAppRefreshToken } from "@/lib/server/app-tokens";
import { appAuthBody, appAuthJson } from "@/lib/server/app-auth-http";
import { validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return appAuthJson({ error: "Invalid request." }, 403);
  const body = await appAuthBody(request);
  if (typeof body?.refreshToken !== "string") return appAuthJson({ error: "Provide a refresh token." }, 400);
  revokeAppRefreshToken(body.refreshToken);
  return appAuthJson({ ok: true });
}
