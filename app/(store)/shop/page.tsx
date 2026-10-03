import { Suspense } from "react";
import { ShopClient } from "./ShopClient";
import { listCategories, listCollections } from "@/lib/server/catalog";
import { availablePublishedProducts } from "@/lib/server/products";
import { storefrontProduct } from "@/lib/storefront-products";

export const dynamic = "force-dynamic";

export default async function ShopPage() {
  const products = (await availablePublishedProducts()).map(storefrontProduct).filter((item) => item !== null);
  return (
    <Suspense fallback={<div className="w shophead">Loading shop…</div>}>
      <ShopClient categories={listCategories().filter((item) => item.status === "active")} collections={listCollections().filter((item) => item.status === "active")} products={products} />
    </Suspense>
  );
}
