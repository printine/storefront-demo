export const MAX_BULK_PRODUCTS = 100;
export type ProductBulkStatus = "draft" | "published";
export type ProductBulkStatusItem = {
  id: string;
  title: string;
  outcome: "updated" | "unchanged" | "failed";
  status: ProductBulkStatus | null;
  updatedAt: number | null;
  error?: string;
};
export type ProductBulkStatusResult = {
  status: ProductBulkStatus;
  updated: number;
  unchanged: number;
  failed: number;
  items: ProductBulkStatusItem[];
};
