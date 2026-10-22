import type { Metadata } from "next";
import Link from "next/link";
import { cache, Fragment, Suspense } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { productSourceJson } from "@/lib/server/product-source-reads";
import { connectionStatus, PrintineApiError } from "@/lib/server/printine";
import { availablePublishedProduct, getProduct, publishedStorefrontProduct } from "@/lib/server/products";
import { easyCustomizationContext } from "@/lib/server/easy-customization-context";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { StoreProductGallery } from "@/components/StoreProductGallery";
import { sanitizeProductDescriptionHtml } from "@/lib/server/product-description";
import { listCategories, listCollections } from "@/lib/server/catalog";
import { ManualProductPurchase } from "@/components/ManualProductPurchase";
import { PrintineCustomizationPicker } from "@/components/PrintineCustomizationPicker";
import { FullCustomProductGallery, FullCustomProductState } from "@/components/FullCustomProductState";
import { mergeProductMedia, sourceMediaForProduct, uploadedMedia } from "@/lib/product-media";
import { NO_INDEX, pageMetadata } from "@/lib/seo";
import { storefrontProduct } from "@/lib/storefront-products";
import { EasyCustomProductOptions } from "@/components/EasyCustomProductOptions";
import { EasyCustomProductState } from "@/components/EasyCustomProductState";
import { EasyCustomProductGallery } from "@/components/EasyCustomProductGallery";
import { EasyRendererPreparation } from "@/components/EasyRendererPreparation";
import { ProductDetailLoading } from "@/components/ProductGridLoading";
import { VariantTintScope } from "@/components/VariantTint";
import { variantTint } from "@/lib/variant-tint";
import { hasPackageMeasurements, productDetailPresentation, type ProductDetailSource } from "@/lib/easy-product-details";

const measure = (value: number | null | undefined, unit: string) => value === null || value === undefined ? "—" : `${value.toLocaleString()} ${unit}`;

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<{ preview?: string; variant?: string; edit?: string; draft?: string }> };

const productForView = cache(async (key: string, preview: boolean) => {
  if (preview) {
    const token = (await cookies()).get(ADMIN_COOKIE)?.value;
    return adminFromSessionToken(token) ? getProduct(key) : null;
  }
  return availablePublishedProduct(key);
});

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const query = await searchParams;
  const preview = query.preview === "1";
  const product = await productForView((await params).id, preview);
  if (!product) return { title: "Product not found", robots: NO_INDEX };
  return pageMetadata(product.seoTitle || product.title, product.seoDescription || `${product.description.slice(0, 110) || `Explore ${product.title}`}. Try this product in the Printine print on demand demo.`, `/products/printine/${product.slug}`, { image: storefrontProduct(product)?.imageUrl, noIndex: preview || query.edit === "1" || Boolean(query.draft) });
}

export default async function PrintineProductPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const query = await searchParams;
  const preview = query.preview === "1";
  // Start the independent approved context read before live publication metadata.
  // The candidate never bypasses the fresh checks below or crosses into page props.
  const candidate = !preview ? publishedStorefrontProduct(id) : null;
  const candidateVariants = candidate?.variants.filter(variant => variant.status === "active" && variant.priceCents !== null) ?? [];
  const candidateVariant = candidateVariants.find(variant => variant.id === query.variant) ?? candidateVariants[0];
  const metadata = (async () => {
    const product = await productForView(id, preview);
    if (!product) notFound();
    if (!preview && id === product.id) {
      const selectedQuery = new URLSearchParams();
      if (query.variant) selectedQuery.set("variant", query.variant);
      if (query.edit === "1") selectedQuery.set("edit", "1");
      if (query.draft) selectedQuery.set("draft", query.draft);
      redirect(`/products/printine/${product.slug}${selectedQuery.size ? `?${selectedQuery}` : ""}`);
    }
    const sourcePath = product.sourceKind === "model" ? `/v1/models/${encodeURIComponent(product.sourceId!)}` : `/v1/design-products/${encodeURIComponent(product.sourceId!)}`;
    let source: ProductDetailSource = {};
    if (product.sourceKind !== "manual") {
      try {
        const connection = connectionStatus();
        if (!connection.connected || connection.appId !== product.sourceAppId || connection.environment !== product.sourceEnvironment) throw new Error("Printine connection changed.");
        source = await productSourceJson<ProductDetailSource>(sourcePath);
        if (!preview && product.sourceKind === "design_product" &&
          (source.id !== product.sourceId || source.revision !== product.sourceVersion || source.mode !== product.customizationMode)) notFound();
      } catch { if (!preview) notFound(); }
    }
    const presentation = productDetailPresentation(product, source);
    const activeVariants = product.variants.filter((variant) => variant.status === "active" && variant.priceCents !== null);
    const initialVariant = activeVariants.find(item => item.id === query.variant) ?? activeVariants[0];
    const initialModelVariantId = initialVariant?.sourceVariantId ?? activeVariants[0]?.sourceVariantId ?? presentation.modelVariants[0]?.id ?? null;
    return { product, source, presentation, activeVariants, initialVariant, initialModelVariantId };
  })();
  const bootstrap = candidate?.slug === id && candidate.id !== id && candidate.sourceKind === "design_product" && candidate.customizationMode === "easy_customize" && candidateVariant
    ? { product: candidate, variantId: candidateVariant.id,
      promise: easyCustomizationContext(candidate.id, candidateVariant.id, metadata.then(value => value.initialModelVariantId ?? undefined))
        .then(data => ({ data })).catch(cause => ({ error: cause instanceof PrintineApiError ? cause.message : "Could not load the approved customization template." })) }
    : null;
  // Stream the optional code-only warm-up before remote metadata settles.
  // Product content and resource URLs remain behind their existing live checks.
  const detail = async () => {
    const { product, source, presentation, activeVariants, initialVariant, initialModelVariantId } = await metadata;
    const { sizeRows, attributes, productionTime, specifications, modelVariants, modelPackageRows, frozenModel } = presentation;
    const hasMeasurements = hasPackageMeasurements(sizeRows);
    const packageRows = hasMeasurements ? sizeRows : modelPackageRows;
    const hasModelMeasurements = !hasMeasurements && hasPackageMeasurements(modelPackageRows);
    const categories = listCategories().filter((item) => item.status === "active" && product.categoryIds.includes(item.id));
    const collections = listCollections().filter((item) => item.status === "active" && product.collectionIds.includes(item.id));
    const startingPrice = activeVariants.length ? Math.min(...activeVariants.map((variant) => variant.priceCents!)) : null;
    const modeLabels = { full_custom: "Full Custom", easy_customize: "Easy Customize", ready_to_buy: "Ready to buy", standard: "Regular product" };
    const fullCustom = product.sourceKind === "model" && product.customizationMode === "full_custom" && !preview && activeVariants.length > 0;
    const easyCustom = product.sourceKind === "design_product" && product.customizationMode === "easy_customize" && !preview && activeVariants.length > 0;
    const readyToBuy = product.sourceKind === "design_product" && product.customizationMode === "ready_to_buy" && !preview;
    const initialContext = bootstrap && easyCustom && frozenModel && source.customizationContext?.available &&
      ["id", "sourceId", "sourceVersion", "sourceModelId", "sourceAppId", "sourceEnvironment"].every(key =>
        product[key as keyof typeof product] === bootstrap.product[key as keyof typeof product]) &&
      bootstrap.variantId === initialVariant?.id
      ? bootstrap.promise : undefined;
    if (fullCustom && query.edit === "1") {
      const variant = activeVariants.find((item) => item.id === query.variant) ?? activeVariants[0];
      const editorParams = new URLSearchParams({ variant: variant.id });
      if (query.draft) editorParams.set("draft", query.draft);
      redirect(`/customize/${encodeURIComponent(product.id)}?${editorParams}`);
    }
    const media = mergeProductMedia(uploadedMedia(product.imageIds, product.imageUrls, product.title, product.imageAltTexts), sourceMediaForProduct(source, product, preview), product.mediaPreferences, product.sourceImageHidden);
    const images = media.filter((item) => item.type === "image").map((item) => item.url);
    const grid = <VariantTintScope className="printine-store-detail__grid" initial={(product.sourceKind === "manual" && !preview) || readyToBuy ? variantTint(activeVariants[0]?.title) : null}>
        <div className="printine-store-detail__media">
          {fullCustom ? <FullCustomProductGallery images={images} media={media} title={product.title} /> : easyCustom ? <EasyCustomProductGallery images={images} media={media} title={product.title} /> : <StoreProductGallery images={images} media={media} title={product.title} />}
        </div>
        <div className="printine-store-detail__summary">
          <div className="ey">{product.sourceKind === "manual" ? "Store product" : `Printine · ${product.sourceKind === "model" ? "Model Catalog" : "Designer Collection"}`}</div>
          <h1 className="title">{product.title}</h1>
          {(product.sourceKind === "manual" && !preview) || readyToBuy ? <ManualProductPurchase productId={product.id} optionName={product.options[0]?.name ?? "Option"} variants={activeVariants.map((variant) => ({ id: variant.id, title: variant.title, priceCents: variant.priceCents! }))} /> : fullCustom ? <PrintineCustomizationPicker /> : easyCustom ? <EasyCustomProductOptions
            key={`${product.id}:${source.revision}`} initialVariantId={query.variant}
            productId={product.id} workId={product.sourceId!} workRevision={product.sourceVersion!}
            modelId={frozenModel?.id} modelVersion={frozenModel?.version} specifications={specifications} modelVariants={modelVariants} options={product.options}
            contextAvailable={Boolean(frozenModel && source.customizationContext?.available)}
            variants={activeVariants.map((variant) => ({ id: variant.id, title: variant.title, optionValues: variant.optionValues, priceCents: variant.priceCents! }))} /> : <>
            <p className="printine-store-detail__price">{startingPrice === null ? "Price pending" : `${activeVariants.length > 1 ? "From " : ""}$${(startingPrice / 100).toFixed(2)}`}</p>
            <div className="integration-callout">{preview ? "This is an admin preview. Open the published product to purchase it." : "Customization and checkout for Printine products will be connected in the next phase."}</div>
          </>}
          {preview ? null : <ul className="purchase-assurance">
            <li><span aria-hidden="true">✳</span>Printed on demand, just for you</li>
            <li><span aria-hidden="true">↗</span>Shipping options and prices shown at checkout</li>
            <li><span aria-hidden="true">✓</span>Test checkout: no payment is collected</li>
          </ul>}
          <div className="printine-store-detail__accordions">
            <details open>
              <summary>Details</summary>
              <div className="printine-store-detail__accordion-body">
                {product.descriptionHtml ? <div className="printine-product-description" dangerouslySetInnerHTML={{ __html: sanitizeProductDescriptionHtml(product.descriptionHtml) }} /> : product.description ? <p className="printine-product-description">{product.description}</p> : null}
                <div className="printine-store-detail__facts">
                  <p><b>Source</b><span>{product.sourceKind === "manual" ? "Store original" : product.sourceKind === "model" ? "Published Printine model" : "Approved designer product"}</span></p>
                  {categories.length ? <p><b>Categories</b><span>{categories.map((item, index) => <Fragment key={item.id}>{index ? ", " : ""}<Link href={`/shop?category=${encodeURIComponent(item.slug)}`}>{item.name}</Link></Fragment>)}</span></p> : null}
                  {collections.length ? <p><b>Collections</b><span>{collections.map((item, index) => <Fragment key={item.id}>{index ? ", " : ""}<Link href={`/shop?collection=${encodeURIComponent(item.slug)}`}>{item.name}</Link></Fragment>)}</span></p> : null}
                  {product.tags.length ? <p><b>Tags</b><span>{product.tags.join(", ")}</span></p> : null}
                  {productionTime ? <p><b>Production time</b><span>{productionTime}</span></p> : null}
                  {source.designer?.name ? <p><b>Designer</b><span>{source.designer.name}</span></p> : null}
                  <p><b>Type</b><span>{modeLabels[product.customizationMode]}</span></p>
                </div>
                {attributes.length ? <dl className="printine-store-detail__attributes">{attributes.map((item) => <div key={item.code}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl> : null}
              </div>
            </details>
            <details open>
              <summary>Shipping &amp; Returns</summary>
              <div className="printine-store-detail__accordion-body printine-store-detail__policy">
                <p>Shipping methods and prices depend on your destination and are shown at checkout. This demo does not collect payment or submit orders for production. Read our <Link href="/shopping-policy">Shopping Policy</Link> for details.</p>
                <p>See our <Link href="/result-policy">Result Policy</Link> for sample return guidance. No real returns or refunds are processed by this demo.</p>
              </div>
            </details>
          </div>
        </div>
      </VariantTintScope>;
    return <main className="w printine-store-detail">
      {preview ? <div className="printine-store-detail__preview-note" role="status"><span><b>Preview</b> · {product.status === "draft" ? "Draft" : "Published"} · Showing saved product data. Only signed-in admins can see this preview.</span><Link href={`/admin/products/${product.id}`}>Back to editor</Link></div> : null}
      <Link href="/shop">← Back to shop</Link>
      {fullCustom ? <FullCustomProductState productId={product.id} options={product.options}
        variants={activeVariants.map((variant) => ({ id: variant.id, title: variant.title, optionValues: variant.optionValues, priceCents: variant.priceCents! }))}
        initialVariantId={query.variant} initialDraftId={query.draft} autoEdit={query.edit === "1"}>{grid}</FullCustomProductState> : easyCustom ? <EasyCustomProductState
        key={`${product.id}:${product.sourceVersion}`} productId={product.id} workId={product.sourceId!} workRevision={product.sourceVersion!}
        modelId={frozenModel?.id} modelVersion={frozenModel?.version} available={Boolean(frozenModel && source.customizationContext?.available)}
        modelVariantIds={modelVariants.map(variant => variant.id)}
        variantModelIds={Object.fromEntries(activeVariants.filter(variant => variant.sourceVariantId).map(variant => [variant.id, variant.sourceVariantId!]))}
        initialContext={initialContext} initialModelVariantId={initialModelVariantId}
        initialVariantId={initialVariant.id}>{grid}</EasyCustomProductState> : grid}
      {hasMeasurements || hasModelMeasurements ? <section className="printine-store-detail__more"><div><h2>{hasModelMeasurements ? "Model size & package reference" : "Size & package details"}</h2><p>{hasModelMeasurements ? "Package measurements from this design's fixed model. Model configurations are shown for reference." : "Package measurements for each variant."}</p><div className="printine-store-detail__table-wrap"><table><thead><tr><th>{hasModelMeasurements ? "Model configuration" : "Variant"}</th><th>Length</th><th>Width</th><th>Height</th><th>Weight</th><th>Volume</th></tr></thead><tbody>{packageRows.map((row) => <tr key={row.id}><th scope="row">{row.title}</th><td>{measure(row.size?.lengthCm, "cm")}</td><td>{measure(row.size?.widthCm, "cm")}</td><td>{measure(row.size?.heightCm, "cm")}</td><td>{measure(row.size?.weightGrams, "g")}</td><td>{measure(row.size?.volumeCm3, "cm³")}</td></tr>)}</tbody></table></div></div></section> : null}
    </main>;
  };
  if (!bootstrap) return detail();
  return <><EasyRendererPreparation />
    <Suspense fallback={<ProductDetailLoading />}>{detail()}</Suspense>
  </>;
}
