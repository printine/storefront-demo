import { modelAttributePresets } from "./model-attributes";
import type { ModelDisplayAttribute } from "./model-presentation";
import type { StoreProduct, StoreVariant } from "./server/products";

export type SourceAttribute = { code: string; label: string; unit: string | null; value: string | number | boolean | string[] };
export type SourcePackaging = { lengthCm: number | null; widthCm: number | null; heightCm: number | null; weightGrams: number | null; volumeCm3: number | null };
export type SourceSpecification = { name: string; values: string[] };
export type EasyModelVariant = { id: string; name?: string; optionValues: Record<string, string> };
export type FrozenDesignModel = {
  id: string;
  frozenVersion: number;
  name?: string;
  specifications?: SourceSpecification[];
  variants?: { id: string; name?: string; optionValues?: Record<string, string>; packaging?: SourcePackaging | null }[];
  attributes?: SourceAttribute[];
  material?: string;
  productionProcess?: string;
  productionDaysMin?: number | null;
  productionDaysMax?: number | null;
};
export type ProductDetailSource = {
  id?: string;
  modelId?: string;
  modelVersion?: number;
  media?: unknown;
  publishedVersion?: number;
  revision?: number;
  variants?: { id: string; packaging?: SourcePackaging | null }[];
  attributes?: SourceAttribute[];
  material?: string;
  productionProcess?: string;
  productionDaysMin?: number | null;
  productionDaysMax?: number | null;
  designer?: { name: string };
  mode?: string;
  customization?: unknown;
  model?: FrozenDesignModel | null;
  customizationContext?: { available: boolean; editable?: boolean; url?: string | null; reason?: string };
};

type ProductDetailsInput = Pick<StoreProduct, "id" | "sourceKind" | "sourceId" | "sourceVersion" | "sourceModelId" | "customizationMode" | "productAttributes" | "modelPresentation" | "variants">;
export type PackageDetailRow = { id: string; title: string; size: SourcePackaging | null };

const nonnegative = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const days = (value: unknown) => Number.isInteger(value) && Number(value) >= 0 ? Number(value) : null;
const packaging = (value: SourcePackaging | null | undefined): SourcePackaging | null => value ? {
  lengthCm: nonnegative(value.lengthCm), widthCm: nonnegative(value.widthCm), heightCm: nonnegative(value.heightCm),
  weightGrams: nonnegative(value.weightGrams), volumeCm3: nonnegative(value.volumeCm3),
} : null;

/** Current catalog data cannot substitute for an approved work's frozen model. */
export function frozenEasyModel(product: ProductDetailsInput, source: ProductDetailSource): FrozenDesignModel | null {
  const model = source.model;
  return product.sourceKind === "design_product" && product.customizationMode === "easy_customize" &&
    source.id === product.sourceId && source.revision === product.sourceVersion && source.mode === "easy_customize" &&
    model && model.id === product.sourceModelId && Number.isInteger(model.frozenVersion) && model.frozenVersion > 0 &&
    (source.modelId === undefined || source.modelId === model.id) &&
    (source.modelVersion === undefined || source.modelVersion === model.frozenVersion) ? model : null;
}

/** Small presentation data only; never projects the approved design document into page props. */
export function productDetailPresentation(product: ProductDetailsInput, source: ProductDetailSource) {
  const model = frozenEasyModel(product, source);
  const facts = product.sourceKind === "model" ? source : model;
  const attributes: ModelDisplayAttribute[] = product.productAttributes ?? (facts ? modelAttributePresets(facts) : []);
  const estimate = (key: "productionDaysMin" | "productionDaysMax") => product.modelPresentation?.[key] === undefined
    ? days(facts?.[key]) : days(product.modelPresentation[key]);
  const productionDaysMin = estimate("productionDaysMin");
  const productionDaysMax = estimate("productionDaysMax");
  const productionTime = productionDaysMin === null && productionDaysMax === null ? null
    : productionDaysMin !== null && productionDaysMax !== null ? `${productionDaysMin}–${productionDaysMax} days`
      : `${productionDaysMin ?? productionDaysMax} days`;
  const sourceVariants = new Map((Array.isArray(source.variants) ? source.variants : []).map((variant) => [variant.id, variant]));
  const sizeRows: PackageDetailRow[] = product.sourceKind !== "manual" ? product.variants.map((variant) => {
    const saved = product.modelPresentation?.sizeChart.find((row) => row.variantId === variant.id);
    const published = product.sourceKind === "model" && variant.sourceVariantId ? sourceVariants.get(variant.sourceVariantId)?.packaging : null;
    return { id: variant.id, title: variant.title, size: packaging(saved ?? published) };
  }) : [];
  const specifications = (Array.isArray(model?.specifications) ? model.specifications : []).filter((spec) => spec && typeof spec.name === "string" && Array.isArray(spec.values))
    .map((spec) => ({ name: spec.name, values: spec.values.filter((value): value is string => typeof value === "string") }));
  const modelPackageRows: PackageDetailRow[] = (Array.isArray(model?.variants) ? model.variants : []).filter((variant) => variant && typeof variant.id === "string")
    .map((variant) => ({ id: variant.id, title: variant.name || Object.values(variant.optionValues ?? {}).join(" / ") || variant.id, size: packaging(variant.packaging) }));
  const modelVariants: EasyModelVariant[] = (Array.isArray(model?.variants) ? model.variants : []).filter(variant => variant && typeof variant.id === "string")
    .map(variant => ({ id: variant.id, name: variant.name, optionValues: Object.fromEntries(Object.entries(variant.optionValues ?? {}).filter(([, value]) => typeof value === "string")) }));
  return { attributes, productionTime, sizeRows, specifications, modelVariants, modelPackageRows, frozenModel: model ? { id: model.id, version: model.frozenVersion, name: model.name || model.id } : null };
}

export const hasPackageMeasurements = (rows: PackageDetailRow[]) => rows.some((row) => row.size && Object.values(row.size).some((value) => value !== null));

/** The priced store SKU and approved Model specification are separate identities. */
export function easyCustomizationContextUrl(productId: string, variantId: StoreVariant["id"], modelVariantId?: string | null) {
  const params = new URLSearchParams({ productId, variantId });
  if (modelVariantId) params.set("modelVariantId", modelVariantId);
  return `/api/store/customization-context?${params}`;
}
