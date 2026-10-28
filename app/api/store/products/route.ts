import { paginatedProductResponse } from "@/lib/server/store-product-list";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return paginatedProductResponse(request);
}
