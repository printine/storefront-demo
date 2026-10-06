import type { ModelPresentation, ModelSizeRow } from "./model-presentation";
import type { StoreVariant } from "./server/products";

export const variantMeasurementFields = [
  { key: "lengthCm", label: "Length", unit: "cm" },
  { key: "widthCm", label: "Width", unit: "cm" },
  { key: "heightCm", label: "Height", unit: "cm" },
  { key: "weightGrams", label: "Weight", unit: "g" },
  { key: "volumeCm3", label: "Volume", unit: "cm³" },
] as const;
export type VariantMeasurementKey = typeof variantMeasurementFields[number]["key"];
export type VariantBulkEdit =
  | { field: "price" | "compare"; value: string | null }
  | { field: "status"; value: "active" | "draft" }
  | { field: "sku"; prefix: string; start: number }
  | { field: "packaging"; values: Partial<Record<VariantMeasurementKey, string | null>>; calculateVolume: boolean };
export type VariantEditorDraft = {
  variants: StoreVariant[];
  prices: Record<string, string>;
  comparePrices: Record<string, string>;
  modelPresentation: ModelPresentation<number | string | null> | null;
};

export function variantPriceCents(text: string): number | null {
  const clean = text.trim();
  if (!clean) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean) || Number(clean) > 1_000_000) throw new Error("Prices must be valid USD amounts with up to two decimal places.");
  return Math.round(Number(clean) * 100);
}

function metric(value: string | number | null): number | null {
  if (value === null || value === "") return null;
  if (typeof value === "string" && !/^\d+(?:\.\d{1,3})?$/.test(value.trim())) throw new Error("Measurements need non-negative numbers with up to three decimal places.");
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1_000_000_000) throw new Error("Measurements must be between 0 and 1,000,000,000.");
  return number;
}

/** Validate the complete edit before returning any changes to the editor. */
export function applyVariantBulkEdit(draft: VariantEditorDraft, ids: string[], edit: VariantBulkEdit): VariantEditorDraft {
  const selected = new Set(ids);
  const targets = draft.variants.filter(v => selected.has(v.id));
  if (!targets.length || targets.length !== selected.size) throw new Error("Select current variants before applying a bulk edit.");
  const next = { ...draft };
  if (edit.field === "price" || edit.field === "compare") {
    if (edit.value !== null && !edit.value.trim()) throw new Error("Enter an amount, or choose Clear value.");
    const amount = edit.value === null ? null : variantPriceCents(edit.value);
    const text = amount === null ? "" : (amount / 100).toFixed(2);
    if (edit.field === "price") next.prices = { ...draft.prices, ...Object.fromEntries(targets.map(v => [v.id, text])) };
    else next.comparePrices = { ...draft.comparePrices, ...Object.fromEntries(targets.map(v => [v.id, text])) };
    for (const v of targets) {
      const price = variantPriceCents(next.prices[v.id] ?? ""), compare = variantPriceCents(next.comparePrices[v.id] ?? "");
      if (price !== null && compare !== null && compare < price) throw new Error(`Compare-at price for ${v.title} must be at least its selling price. Update or clear the compare-at price first.`);
    }
  } else if (edit.field === "status") {
    if (!["active", "draft"].includes(edit.value)) throw new Error("Choose Active or Draft.");
    next.variants = draft.variants.map(v => selected.has(v.id) ? { ...v, status: edit.value } : v);
  } else if (edit.field === "sku") {
    if (!Number.isSafeInteger(edit.start) || edit.start < 1 || edit.start > 999_999) throw new Error("The starting number must be a whole number between 1 and 999,999.");
    const skus = new Map(targets.map((v, index) => [v.id, `${edit.prefix.trim()}-${String(edit.start + index).padStart(3, "0")}`]));
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(edit.prefix.trim()) || [...skus.values()].some(sku => sku.length > 64)) throw new Error("Use a SKU prefix with letters, numbers, dots, hyphens or underscores. Each generated SKU must fit within 64 characters.");
    next.variants = draft.variants.map(v => skus.has(v.id) ? { ...v, sku: skus.get(v.id)! } : v);
    if (new Set(next.variants.map(v => v.sku.trim().toLowerCase())).size !== next.variants.length) throw new Error("These SKUs conflict with another variant. Choose a different prefix or starting number.");
  } else if (edit.field === "packaging") {
    const entries = Object.entries(edit.values) as [VariantMeasurementKey, string | null][];
    if (!entries.length && !edit.calculateVolume) throw new Error("Choose at least one packaging field to update.");
    const patch = Object.fromEntries(entries.map(([key, value]) => [key, metric(value)]));
    const existing = new Map(draft.modelPresentation?.sizeChart.map(row => [row.variantId, row]) ?? []);
    const sizeChart = draft.variants.map(v => {
      const row: ModelSizeRow<number | string | null> = existing.get(v.id) ?? { variantId: v.id, lengthCm: null, widthCm: null, heightCm: null, weightGrams: null, volumeCm3: null };
      if (!selected.has(v.id)) return row;
      const updated = { ...row, ...patch };
      if (edit.calculateVolume) {
        const dimensions = [updated.lengthCm, updated.widthCm, updated.heightCm].map(metric);
        updated.volumeCm3 = dimensions.some(n => n === null) ? null : metric(Math.round(dimensions.reduce<number>((total, n) => total * n!, 1) * 1000) / 1000);
      }
      return updated;
    });
    next.modelPresentation = { ...draft.modelPresentation, sizeChart };
  }
  return next;
}
