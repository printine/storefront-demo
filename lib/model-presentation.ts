/** Merchant-owned display data for a product linked to a published Printine Model. */
export type ModelSizeRow<T = number | null> = {
  variantId: string;
  lengthCm: T;
  widthCm: T;
  heightCm: T;
  weightGrams: T;
  volumeCm3: T;
};

export type ModelDisplayAttribute = { code: string; label: string; value: string };

export type ModelPresentation<T = number | null> = {
  sizeChart: ModelSizeRow<T>[];
  /** Optional for products saved before store-owned production time was introduced. */
  productionDaysMin?: T;
  productionDaysMax?: T;
};
