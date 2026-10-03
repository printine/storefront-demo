import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { printineRequest } from "@/lib/server/printine";
import { availablePublishedProducts, getProduct } from "@/lib/server/products";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { modelAttributePresets } from "@/lib/model-attributes";
import { StoreProductGallery } from "@/components/StoreProductGallery";
import { sanitizeProductDescriptionHtml } from "@/lib/server/product-description";

type SourceAttribute = { code: string; label: string; unit: string | null; value: string | number | boolean | string[] };
type SourcePackaging = { lengthCm: number | null; widthCm: number | null; heightCm: number | null; weightGrams: number | null; volumeCm3: number | null };
type ProductSource = {
  categories?: { name: string }[];
  tags?: { name: string }[];
  variants?: { id: string; packaging?: SourcePackaging | null }[];
  attributes?: SourceAttribute[];
  material?: string;
  productionProcess?: string;
  productionDaysMin?: number | null;
  productionDaysMax?: number | null;
  designer?: { name: string };
  mode?: string;
};
const measure = (value: number | null | undefined, unit: string) => value === null || value === undefined ? "—" : `${value.toLocaleString()} ${unit}`;

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<{ preview?: string }> };

const productForView = cache(async (key: string, preview: boolean) => {
  if (preview) {
    const token = (await cookies()).get(ADMIN_COOKIE)?.value;
    return adminFromSessionToken(token) ? getProduct(key) : null;
  }
  return (await availablePublishedProducts()).find((item) => item.id === key || item.slug === key) ?? null;
});

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const preview = (await searchParams).preview === "1";
  const product = await productForView((await params).id, preview);
  if (!product) notFound();
  return {
    title: product.seoTitle || product.title,
    description: product.seoDescription || product.description.slice(0, 160) || `Discover ${product.title} at Canvas & Co.`,
    ...(preview ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function PrintineProductPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const preview = (await searchParams).preview === "1";
  const product = await productForView(id, preview);
  if (!product) notFound();
  if (!preview && id === product.id) redirect(`/products/printine/${product.slug}`);
  const sourcePath = product.sourceKind === "model" ? `/v1/models/${encodeURIComponent(product.sourceId!)}` : `/v1/design-products/${encodeURIComponent(product.sourceId!)}`;
  let source: ProductSource = {};
  if (product.sourceKind !== "manual") {
    try { source = await (await printineRequest(sourcePath)).json() as ProductSource; } catch { if (!preview) notFound(); }
  }
  const sourceVariants = new Map(source.variants?.map((variant) => [variant.id, variant]) ?? []);
  const sizeRows = product.sourceKind === "model" ? product.variants.map((variant) => {
    const saved = product.modelPresentation?.sizeChart.find((row) => row.variantId === variant.id);
    const published = variant.sourceVariantId ? sourceVariants.get(variant.sourceVariantId)?.packaging : null;
    return { id: variant.id, title: variant.title, size: saved ?? published ?? null };
  }) : [];
  const attributes = product.productAttributes ?? (product.sourceKind === "model" ? modelAttributePresets(source) : []);
  const productionDaysMin = product.sourceKind === "model" ? product.modelPresentation?.productionDaysMin === undefined ? source.productionDaysMin ?? null : product.modelPresentation.productionDaysMin : null;
  const productionDaysMax = product.sourceKind === "model" ? product.modelPresentation?.productionDaysMax === undefined ? source.productionDaysMax ?? null : product.modelPresentation.productionDaysMax : null;
  const productionTime = productionDaysMin === null && productionDaysMax === null ? null : productionDaysMin !== null && productionDaysMax !== null ? `${productionDaysMin}–${productionDaysMax} days` : `${productionDaysMin ?? productionDaysMax} days`;
  const hasMeasurements = sizeRows.some((row) => row.size && [row.size.lengthCm, row.size.widthCm, row.size.heightCm, row.size.weightGrams, row.size.volumeCm3].some((value) => value !== null));
  return <main className="w printine-store-detail">
    {preview ? <div className="printine-store-detail__preview-note" role="status"><span><b>Preview</b> · {product.status === "draft" ? "Draft" : "Published"} · Showing saved product data. Only signed-in admins can see this preview.</span><Link href={`/admin/products/${product.id}`}>Back to editor</Link></div> : null}
    <Link href="/shop">← Back to shop</Link>
    <div className="printine-store-detail__grid">
      <StoreProductGallery images={product.imageUrls.length ? product.imageUrls : product.sourceKind !== "manual" && !product.sourceImageHidden ? [preview ? `/api/admin/printine/images/${product.sourceKind}/${encodeURIComponent(product.sourceId!)}` : `/api/store/printine-images/${product.id}`] : []} title={product.title} />
      <div>
        <div className="ey">{product.sourceKind === "manual" ? "Store product" : `Printine · ${product.sourceKind === "model" ? "Model Catalog" : "Designer Collection"}`}</div>
        <h1 className="title">{product.title}</h1>
        {product.descriptionHtml ? <div className="printine-product-description" dangerouslySetInnerHTML={{ __html: sanitizeProductDescriptionHtml(product.descriptionHtml) }} /> : product.description ? <p className="printine-product-description">{product.description}</p> : null}
        <div className="printine-store-detail__facts">
          <p><b>Source</b><span>{product.sourceKind === "manual" ? "Store original" : product.sourceKind === "model" ? "Published Printine model" : "Approved designer product"}</span></p>
          {source.categories?.length ? <p><b>Category</b><span>{source.categories.map((item) => item.name).join(", ")}</span></p> : null}
          {source.tags?.length ? <p><b>Tags</b><span>{source.tags.map((item) => item.name).join(", ")}</span></p> : null}
          {source.variants?.length ? <p><b>Options</b><span>{source.variants.length} published variants</span></p> : null}
          {productionTime ? <p><b>Production time</b><span>{productionTime}</span></p> : null}
          {source.designer?.name ? <p><b>Designer</b><span>{source.designer.name}</span></p> : null}
          <p><b>Type</b><span>{product.customizationMode.replaceAll("_", " ")}</span></p>
          <p><b>Price</b><span>{product.variants.some((variant) => variant.status === "active" && variant.priceCents !== null) ? `From $${(Math.min(...product.variants.filter((variant) => variant.status === "active" && variant.priceCents !== null).map((variant) => variant.priceCents!)) / 100).toFixed(2)}` : "Price pending"}</span></p>
        </div>
        <div className="integration-callout">Product details are available to explore. Checkout integration is planned for the next phase.</div>
      </div>
    </div>
    {attributes.length || hasMeasurements ? <section className="printine-store-detail__more">
      {attributes.length ? <div><h2>Product details</h2><dl className="printine-store-detail__attributes">{attributes.map((item) => <div key={item.code}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></div> : null}
      {hasMeasurements ? <div><h2>Size &amp; package details</h2><p>Package measurements for each variant.</p><div className="printine-store-detail__table-wrap"><table><thead><tr><th>Variant</th><th>Length</th><th>Width</th><th>Height</th><th>Weight</th><th>Volume</th></tr></thead><tbody>{sizeRows.map((row) => <tr key={row.id}><th scope="row">{row.title}</th><td>{measure(row.size?.lengthCm, "cm")}</td><td>{measure(row.size?.widthCm, "cm")}</td><td>{measure(row.size?.heightCm, "cm")}</td><td>{measure(row.size?.weightGrams, "g")}</td><td>{measure(row.size?.volumeCm3, "cm³")}</td></tr>)}</tbody></table></div></div> : null}
    </section> : null}
  </main>;
}
