import type { NextRequest } from "next/server";
import { proxyEditorAssets } from "@/lib/server/editor-assets";
export const runtime = "nodejs";
export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyEditorAssets(request, (await context.params).path);
}
export function HEAD() { return new Response(null, {status:405,headers:{Allow:"GET"}}); }
