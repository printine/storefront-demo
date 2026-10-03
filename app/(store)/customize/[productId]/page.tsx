import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SavedCustomDesignGallery } from "@/components/SavedCustomDesignGallery";
import { FullCustomDesigner } from "@/components/FullCustomDesigner";
import { customizationBasePlate, customizationContext, customizationProductInfo } from "@/lib/server/customization";
import { availablePublishedProducts } from "@/lib/server/products";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Customize your product", robots: { index: false, follow: false } };

export default async function FullCustomPage({ params, searchParams }: {
  params: Promise<{ productId: string }>;
  searchParams: Promise<{ variant?: string; saved?: string }>;
}) {
  const { productId } = await params;
  const { variant: variantId, saved } = await searchParams;
  const product = (await availablePublishedProducts()).find((item) => item.id === productId);
  if (!product || product.sourceKind !== "model" || product.customizationMode !== "full_custom" || !product.sourceId || !product.sourceVersion) notFound();
  const variant = product.variants.find((item) => item.id === variantId && item.status === "active" && item.priceCents !== null);
  if (!variant) notFound();

  const backHref = `/products/printine/${product.slug}`;
  const context = await customizationContext(productId, variant.id);
  const placements = context?.manifest.placements || [];
  const images = product.imageUrls.length ? product.imageUrls : !product.sourceImageHidden ? [`/api/store/printine-images/${product.id}`] : [];

  return <main className="w full-custom-page">
    <Link className="full-custom-page__back" href={backHref}>← Back to product</Link>
    <div className="full-custom-page__heading"><span className="ey">Full Custom · Printine Model</span><h1>Customization setup</h1><p>{product.title}</p></div>
    <div className="full-custom-page__layout">
      <SavedCustomDesignGallery images={images} title={product.title} productId={product.id} variantId={variant.id}
        basePlate={context ? customizationBasePlate(context) : null} />
      <section className="full-custom-page__panel" aria-labelledby="customize-selection">
        <div className="full-custom-page__step">01 / Product setup</div>
        <h2 id="customize-selection">Your selection</h2>
        {!Object.keys(variant.optionValues).length ? <div className="full-custom-page__selection"><span>Specification</span><strong>{variant.title}</strong></div> : null}
        {Object.entries(variant.optionValues).map(([name, value]) => <div className="full-custom-page__selection" key={name}><span>{name}</span><strong>{value}</strong></div>)}
        <div className="full-custom-page__selection"><span>Price</span><strong>${(variant.priceCents! / 100).toFixed(2)}</strong></div>
        {context ? <>
          <div className="full-custom-page__areas"><h3>Printable areas</h3><ul>{placements.map((area) => <li key={area.id}><span>{area.name || area.code}</span>{Number.isFinite(area.widthMm) && Number.isFinite(area.heightMm) && area.widthMm > 0 && area.heightMm > 0 ? <small>{area.widthMm.toFixed(1)} × {area.heightMm.toFixed(1)} mm</small> : null}</li>)}</ul></div>
          <p className="full-custom-page__note">Create your design for this specification. Your draft is saved in this shop when you select Save in the editor.</p>
          <FullCustomDesigner productId={product.id} variantId={variant.id} modelId={context.manifest.id} basePlate={customizationBasePlate(context)} productInfo={customizationProductInfo(context)} savedInitially={saved === "1"} />
        </> : <p className="full-custom-page__note" role="status">This Model version or specification is temporarily unavailable for customization. Please return to the product page and try again later.</p>}
        <Link className="full-custom-page__return" href={backHref}>Back to product</Link>
      </section>
    </div>
  </main>;
}
