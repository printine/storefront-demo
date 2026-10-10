import { notFound } from "next/navigation";
import { FullCustomDesigner } from "@/components/FullCustomDesigner";
import { availablePublishedProducts } from "@/lib/server/products";

export const dynamic = "force-dynamic";

export default async function FullCustomPage({ params, searchParams }: {
  params: Promise<{ productId: string }>;
  searchParams: Promise<{ variant?: string; draft?: string }>;
}) {
  const { productId } = await params;
  const { variant: variantId, draft: draftId } = await searchParams;
  const product = (await availablePublishedProducts()).find((item) => item.id === productId);
  if (!product || product.sourceKind !== "model" || product.customizationMode !== "full_custom" || !product.sourceId || !product.sourceVersion) notFound();
  const variant = product.variants.find((item) => item.id === variantId && item.status === "active" && item.priceCents !== null);
  if (!variant) notFound();

  const productParams = new URLSearchParams({ variant: variant.id });
  if (draftId) productParams.set("draft", draftId);
  const returnHref = `/products/printine/${encodeURIComponent(product.slug)}?${productParams}`;

  return <FullCustomDesigner productId={product.id} variantId={variant.id} draftId={draftId} returnHref={returnHref} />;
}
