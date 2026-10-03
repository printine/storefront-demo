import { listCategories, listCollections } from "@/lib/server/catalog";
import { json } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET() {
  return json({
    categories: listCategories().filter((item) => item.status === "active"),
    collections: listCollections().filter((item) => item.status === "active"),
  });
}
