import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { availablePublishedProducts } from "@/lib/server/products";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customize your product", robots: { index: false, follow: false } };

export default async function FullCustomPage({ params, searchParams }: {
  params: Promise<{ productId: string }>;
  searchParams: Promise<{ variant?: string }>;
}) {
  const { productId } = await params;
  const { variant: variantId } = await searchParams;
  const product = (await availablePublishedProducts()).find((item) => item.id === productId);
  if (!product || product.sourceKind !== "model" || product.customizationMode !== "full_custom" || !product.sourceId || !product.sourceVersion) notFound();
  const variant = product.variants.find((item) => item.id === variantId && item.status === "active" && item.priceCents !== null);
  if (!variant) notFound();

  redirect(`/products/printine/${product.slug}?variant=${encodeURIComponent(variant.id)}&edit=1`);
}
