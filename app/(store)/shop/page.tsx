import { Suspense } from "react";
import { ShopClient } from "./ShopClient";
import { listCategories, listCollections } from "@/lib/server/catalog";
import { availablePublishedProducts } from "@/lib/server/products";

export const dynamic = "force-dynamic";

export default async function ShopPage() {
  const connectedProducts = await availablePublishedProducts();
  return (
    <Suspense fallback={<div className="w shophead">Loading shop…</div>}>
      <ShopClient categories={listCategories().filter((item) => item.status === "active")} collections={listCollections().filter((item) => item.status === "active")} connectedProducts={connectedProducts} />
    </Suspense>
  );
}
