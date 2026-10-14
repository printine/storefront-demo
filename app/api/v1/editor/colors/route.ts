import type { NextRequest } from "next/server";
import { readEditorColors } from "@/lib/server/editor-colors";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Store-owned public palette: no customer identity, App Key or upstream service required. */
export function GET(request: NextRequest) {
  if (request.nextUrl.search) return Response.json({ data: null, error: { message: "Color lists do not accept query parameters." } }, { status: 400, headers });
  try {
    return Response.json({ success: true, data: readEditorColors().colors.map(color => color.hex) }, { headers });
  } catch {
    return Response.json({ data: null, error: { message: "The store color palette could not be loaded. Try again later." } }, { status: 503, headers });
  }
}

export function HEAD() {
  return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
}
