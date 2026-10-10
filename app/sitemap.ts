import type { MetadataRoute } from "next";
import { canonicalUrl } from "@/lib/seo";
import { pagePath } from "@/lib/pages";
import { listPublicPages } from "@/lib/server/pages";
import { availablePublishedProducts } from "@/lib/server/products";
import { storefrontProduct } from "@/lib/storefront-products";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const products = (await availablePublishedProducts()).map(storefrontProduct).filter(product => product !== null);
  return [
    ...["/", "/shop", "/about", "/faq", "/contact", "/terms-of-service", "/shopping-policy", "/privacy-policy", "/result-policy"].map(path => ({ url: canonicalUrl(path) })),
    ...products.map(product => ({ url: canonicalUrl(`/products/printine/${product.slug}`), lastModified: new Date(product.updatedAt * 1000) })),
    ...listPublicPages().map(page => ({ url: canonicalUrl(pagePath(page.slug)), lastModified: new Date(Math.max(page.updatedAt, page.publishAt ?? 0) * 1000) })),
  ];
}
