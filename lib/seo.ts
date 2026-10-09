import type { Metadata } from "next";

export const SITE_NAME = "Printine Demo";
export const SITE_TITLE = "Print on Demand Demo | Printine";
export const SITE_DESCRIPTION = "Try Printine's print on demand demo. Customize products, preview your designs, and explore a storefront with test checkout. No payment or live production.";
export const SITE_URL = new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://demo.printine.dev").origin;
// Set this only after the source repository is publicly accessible.
export const SOURCE_CODE_URL = process.env.NEXT_PUBLIC_SOURCE_CODE_URL || null;
export const NO_INDEX: Metadata["robots"] = { index: false, follow: false };
export const canonicalUrl = (path: string) => new URL(path, SITE_URL).toString();

export function pageMetadata(title: string, description: string, path: string, options: { image?: string | null; noIndex?: boolean; home?: boolean } = {}): Metadata {
  const fullTitle = options.home ? SITE_TITLE : `${title} | ${SITE_NAME}`;
  const image = options.image ? { url: canonicalUrl(options.image), alt: title } : { url: canonicalUrl("/printine-demo-og.png"), width: 1200, height: 630, alt: "Printine print on demand demo — customize, preview and test checkout" };
  return {
    title: { absolute: fullTitle }, description,
    alternates: { canonical: canonicalUrl(path) },
    openGraph: { title: fullTitle, description, url: canonicalUrl(path), siteName: SITE_NAME, type: "website", images: [image] },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [image] },
    ...(options.noIndex ? { robots: NO_INDEX } : {}),
  };
}
