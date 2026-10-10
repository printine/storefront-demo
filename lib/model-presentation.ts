/** Merchant-owned packaging and production estimates for a Printine product. Not a remote variant binding. */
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
  /** Provenance of copied reference values; does not freeze a design's production model/variant. */
  sourceReference?: { kind: "design_model_reference"; modelId: string; publishedVersion: number; fetchedAt: string };
  /** Optional for products saved before store-owned production time was introduced. */
  productionDaysMin?: T;
  productionDaysMax?: T;
};
