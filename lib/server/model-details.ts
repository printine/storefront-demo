import { assertModelSourceMatches, getProduct, pinnedModel, ProductError } from "./products";
import { connectionStatus, printineRequest } from "./printine";

export type ModelPackaging = { lengthCm: number | null; widthCm: number | null; heightCm: number | null; volumeCm3: number | null; weightGrams: number | null };
export type ModelDetails = {
  modelId: string;
  modelName: string;
  scope: "pinned_model" | "design_model_reference";
  fetchedAt: string;
  publishedVersion: number;
  material: string;
  productionProcess: string;
  productionDaysMin: number | null;
  productionDaysMax: number | null;
  specs: { name: string; values: string[] }[];
  attributes: { code: string; label: string; unit: string | null; value: string | number | boolean | string[] }[];
  variants: { id: string; name: string; optionValues: Record<string, string>; salePrice: number | null; saleCurrency: string; packaging: ModelPackaging | null }[];
};

type RemoteModelDetails = Partial<ModelDetails> & { id?: string; name?: string; publishedVersion?: number };
const measure = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const days = (value: unknown) => Number.isInteger(value) && Number(value) >= 0 ? Number(value) : null;

// Design works do not expose a frozen model version or sellable variant mapping yet.
// Their associated model's current public details are reference data, never a production binding.
// Only public salePrice is exposed as source cost; Mockup's internal costPrice stays private.
export async function getModelDetails(productId: string): Promise<ModelDetails> {
  const product = getProduct(productId);
  if (!product) throw new ProductError("Product not found.", 404);
  if (product.sourceKind === "manual" || !product.sourceId) throw new ProductError("This product has no Printine Model details.", 409);
  const connection = connectionStatus();
  if (!connection.connected || connection.environment !== product.sourceEnvironment) {
    throw new ProductError("Connect a Printine App in this product's original environment to view Model details.", 409);
  }
  const isDesign = product.sourceKind === "design_product";
  let modelId = product.sourceId;
  if (isDesign) {
    if (connection.appId !== product.sourceAppId) throw new ProductError("Reconnect the original Printine App to view this design work's Model details.", 409);
    const work = await (await printineRequest(`/v1/design-products/${encodeURIComponent(product.sourceId)}`)).json() as { id?: string; modelId?: string; revision?: number; mode?: string };
    if (work.id !== product.sourceId || work.revision !== product.sourceVersion || work.mode !== product.customizationMode || !work.modelId || work.modelId !== product.sourceModelId) {
      throw new ProductError("Design work changed. Refresh the approved work before loading its Model reference.", 409);
    }
    modelId = work.modelId;
  }
  const remote = isDesign ? await (await printineRequest(`/v1/models/${encodeURIComponent(modelId)}`)).json() as RemoteModelDetails
    : await pinnedModel(product) as RemoteModelDetails;
  if (remote.id !== modelId || !Number.isInteger(remote.publishedVersion) || Number(remote.publishedVersion) < 1) {
    throw new ProductError("The associated published Model details are unavailable.", 409);
  }
  if (!isDesign && remote.publishedVersion !== product.sourceVersion) {
    throw new ProductError("The published Model version has changed. Replace the Model to load its new details.", 409);
  }
  if (!isDesign) assertModelSourceMatches(product, { id: remote.id, publishedVersion: remote.publishedVersion!, variants: remote.variants });
  const current = connectionStatus();
  if (!current.connected || current.appId !== connection.appId || current.environment !== connection.environment) {
    throw new ProductError("The Printine connection changed while loading Model details. Try again.", 409);
  }
  const specs = Array.isArray(remote.specs) ? remote.specs.filter((item) => item && typeof item.name === "string" && Array.isArray(item.values))
    .map((item) => ({ name: item.name, values: item.values.filter((value): value is string => typeof value === "string") })) : [];
  const attributes = Array.isArray(remote.attributes) ? remote.attributes.filter((item) => item && typeof item.code === "string" && typeof item.label === "string" && (typeof item.value === "string" || typeof item.value === "number" || typeof item.value === "boolean" || Array.isArray(item.value)))
    .map((item) => ({ code: item.code, label: item.label, unit: typeof item.unit === "string" ? item.unit : null, value: item.value })) : [];
  const variants = Array.isArray(remote.variants) ? remote.variants.filter((item) => item && typeof item.id === "string")
    .map((item) => ({
      id: item.id,
      name: typeof item.name === "string" ? item.name : item.id,
      optionValues: item.optionValues && typeof item.optionValues === "object" ? item.optionValues : {},
      salePrice: measure(item.salePrice),
      saleCurrency: typeof item.saleCurrency === "string" && /^[A-Z]{3}$/.test(item.saleCurrency) ? item.saleCurrency : "CNY",
      packaging: item.packaging && typeof item.packaging === "object" ? {
        lengthCm: measure(item.packaging.lengthCm), widthCm: measure(item.packaging.widthCm), heightCm: measure(item.packaging.heightCm),
        volumeCm3: measure(item.packaging.volumeCm3), weightGrams: measure(item.packaging.weightGrams),
      } : null,
    })) : [];
  return {
    modelId,
    modelName: typeof remote.name === "string" ? remote.name : modelId,
    scope: isDesign ? "design_model_reference" : "pinned_model",
    fetchedAt: new Date().toISOString(),
    publishedVersion: remote.publishedVersion!,
    material: typeof remote.material === "string" ? remote.material : "",
    productionProcess: typeof remote.productionProcess === "string" ? remote.productionProcess : "",
    productionDaysMin: days(remote.productionDaysMin),
    productionDaysMax: days(remote.productionDaysMax),
    specs, attributes, variants,
  };
}
