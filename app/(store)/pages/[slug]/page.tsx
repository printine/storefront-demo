import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { getPageBySlug, getPublicPage } from "@/lib/server/pages";
import { sanitizeProductDescriptionHtml } from "@/lib/server/product-description";
import { pagePath, pageVisibility } from "@/lib/pages";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ preview?: string }> };
const resolvePage = cache(async (slug: string, preview: boolean) => {
  if (preview && adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value)) return getPageBySlug(slug);
  return getPublicPage(slug);
});
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const preview = (await searchParams).preview === "1";
  const page = await resolvePage((await params).slug, preview);
  if (!page) return { title: "Page not found", robots: { index: false, follow: false } };
  return { title: `${page.seoTitle || page.title} | Canvas & Co.`, description: page.seoDescription || page.contentText.slice(0, 160), alternates: { canonical: pagePath(page.slug) }, ...(preview ? { robots: { index: false, follow: false } } : {}) };
}
export default async function ContentPage({ params, searchParams }: Props) {
  const preview = (await searchParams).preview === "1";
  const page = await resolvePage((await params).slug, preview);
  if (!page) notFound();
  // Only a valid admin session may see unpublished content, even with ?preview=1.
  const adminPreview = preview && Boolean(adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value));
  return <div className="store-content-page">
    {adminPreview ? <div className="store-page-preview"><span>Page preview · {pageVisibility(page)}</span><Link href={`/admin/pages/${page.id}`}>Back to editor ↗</Link></div> : null}
    <div className="store-content-page__inner"><Link href="/shop" className="store-content-page__back">← Back to shop</Link><header><div className="ey">CANVAS & CO.</div><h1>{page.title}</h1></header><article className="store-content-page__body" dangerouslySetInnerHTML={{ __html: sanitizeProductDescriptionHtml(page.contentHtml) }} /></div>
  </div>;
}
