import type { NextRequest } from "next/server";
import { availablePublishedProduct } from "@/lib/server/products";
import { productSourceJson, withProductSourceReads } from "@/lib/server/product-source-reads";
import { productDetailPresentation, type ProductDetailSource } from "@/lib/easy-product-details";
import { mergeProductMedia, sourceMediaForProduct, uploadedMedia } from "@/lib/product-media";
import { listCategories, listCollections } from "@/lib/server/catalog";
import { sanitizeProductDescriptionHtml } from "@/lib/server/product-description";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public product-detail read used by the mobile client.
 *
 * This intentionally projects only storefront-safe fields. The source document,
 * application/environment identifiers, image storage IDs and admin metadata are
 * never returned.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!id || id.length > 160) return error("Product not found.", 404);

  const product = await availablePublishedProduct(id);
  if (!product) return error("Product not found.", 404);

  let source: ProductDetailSource = {};
  if (product.sourceKind !== "manual") {
    try {
      const sourcePath = product.sourceKind === "model"
        ? `/v1/models/${encodeURIComponent(product.sourceId!)}`
        : `/v1/design-products/${encodeURIComponent(product.sourceId!)}`;
      source = await withProductSourceReads(() => productSourceJson<ProductDetailSource>(sourcePath));
      if (product.sourceKind === "design_product" &&
        (source.id !== product.sourceId || source.revision !== product.sourceVersion || source.mode !== product.customizationMode)) {
        return error("Product not found.", 404);
      }
      if (product.sourceKind === "model" && source.id !== undefined && source.id !== product.sourceId) {
        return error("Product not found.", 404);
      }
    } catch {
      return error("Product not found.", 404);
    }
  }

  const presentation = productDetailPresentation(product, source);
  const activeVariants = product.variants.filter(
    (variant) => variant.status === "active" && variant.priceCents !== null,
  );
  if (!activeVariants.length) return error("Product unavailable.", 409);

  const media = mergeProductMedia(
    uploadedMedia(product.imageIds, product.imageUrls, product.title, product.imageAltTexts ?? []),
    sourceMediaForProduct(source, product),
    product.mediaPreferences,
    product.sourceImageHidden,
  );
  const categories = listCategories()
    .filter((category) => category.status === "active" && product.categoryIds.includes(category.id))
    .map(({ id: categoryId, name, slug }) => ({ id: categoryId, name, slug }));
  const collections = listCollections()
    .filter((collection) => collection.status === "active" && product.collectionIds.includes(collection.id))
    .map(({ id: collectionId, name, slug }) => ({ id: collectionId, name, slug }));

  return json({
    product: {
      id: product.id,
      slug: product.slug,
      title: product.title,
      description: product.description,
      descriptionHtml: product.descriptionHtml
        ? sanitizeProductDescriptionHtml(product.descriptionHtml)
        : null,
      sourceKind: product.sourceKind,
      customizationMode: product.customizationMode,
      tags: product.tags,
      currency: product.currency,
      imageUrl: product.imageUrl,
      fromPriceCents: Math.min(...activeVariants.map((variant) => variant.priceCents!)),
      options: product.options.map((option) => ({
        name: option.name,
        values: option.values.map((value) => ({
          value: value.value,
          ...(value.colorHex ? { colorHex: value.colorHex } : {}),
        })),
      })),
      variants: activeVariants.map((variant) => ({
        id: variant.id,
        title: variant.title,
        optionValues: variant.optionValues,
        priceCents: variant.priceCents,
        compareAtCents: variant.compareAtCents,
      })),
      media: media.map((item) => ({
        id: item.id,
        type: item.type,
        url: item.url,
        name: item.name,
        ...(item.role ? { role: item.role } : {}),
        ...(item.mime ? { mime: item.mime } : {}),
      })),
      categories,
      collections,
      attributes: presentation.attributes,
      productionTime: presentation.productionTime,
      sizeRows: presentation.sizeRows,
      modelPackageRows: presentation.modelPackageRows,
      specifications: presentation.specifications,
      modelVariants: presentation.modelVariants,
      frozenModel: presentation.frozenModel,
      material: source.material ?? null,
      productionProcess: source.productionProcess ?? null,
      designerName: source.designer?.name ?? null,
      customization: {
        available: product.customizationMode === "easy_customize" || product.customizationMode === "full_custom",
        mode: product.customizationMode,
      },
    },
  });
}
