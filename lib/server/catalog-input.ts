import { cleanText } from "./http";
import { slugFromName, validProductIds, validSlug, type CatalogStatus } from "./catalog";
import { validImageId } from "./catalog-image";

export type CategoryInput = { name: string; slug: string; imageId: string | null; parentId: string | null; status: CatalogStatus; productIds: string[] };
export type CollectionInput = { name: string; slug: string; imageId: string | null; description: string; status: CatalogStatus; productIds: string[] };

function base(body: Record<string, unknown>, existing?: { name: string; slug: string; imageId: string | null; status: CatalogStatus; productIds: string[] }) {
  const name = body.name === undefined ? existing?.name : cleanText(body.name, 120);
  const slug = body.slug === undefined ? (existing ? existing.slug : slugFromName(name ?? "")) : body.slug;
  const status = body.status === undefined ? existing?.status ?? "active" : body.status;
  const imageId = body.imageId === undefined ? existing?.imageId ?? null : body.imageId;
  const productIds = body.productIds === undefined ? existing?.productIds ?? [] : body.productIds;
  if (!name || !validSlug(slug) || (status !== "active" && status !== "hidden") || (imageId !== null && !validImageId(imageId)) || !validProductIds(productIds)) return null;
  return { name, slug, imageId, status: status as CatalogStatus, productIds };
}

export function categoryInput(body: Record<string, unknown>, existing?: CategoryInput): CategoryInput | null {
  const common = base(body, existing);
  const parentId = body.parentId === undefined ? existing?.parentId ?? null : body.parentId;
  return common && (parentId === null || (typeof parentId === "string" && parentId.length <= 80)) ? { ...common, parentId } : null;
}

export function collectionInput(body: Record<string, unknown>, existing?: CollectionInput): CollectionInput | null {
  const common = base(body, existing);
  const description = body.description === undefined ? existing?.description ?? "" : body.description;
  return common && typeof description === "string" && description.trim().length <= 500 ? { ...common, description: description.trim() } : null;
}
