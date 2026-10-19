import { Suspense } from "react";
import { ShopPageLoading } from "@/components/ProductGridLoading";
import { ShopClient } from "./ShopClient";
import { listCategories, listCollections } from "@/lib/server/catalog";
import { publishedStorefrontProducts } from "@/lib/server/products";
import { storefrontProduct } from "@/lib/storefront-products";
import { pageMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";
export async function generateMetadata({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  return pageMetadata("Print on Demand Product Catalog", "Explore products in the Printine POD demo. Try product customization, preview your artwork, and follow a test shopping journey.", "/shop", { noIndex: ["category", "collection", "type", "sort", "min", "max"].some(key => query[key] !== undefined) });
}

export default function ShopPage() {
  const products = publishedStorefrontProducts().map(storefrontProduct).filter((item) => item !== null);
  return (
    <Suspense fallback={<ShopPageLoading />}>
      <ShopClient categories={listCategories().filter((item) => item.status === "active")} collections={listCollections().filter((item) => item.status === "active")} products={products} />
    </Suspense>
  );
}
