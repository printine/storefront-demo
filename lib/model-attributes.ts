import type { ModelDisplayAttribute } from "./model-presentation";

type SourceAttribute = { code: string; label: string; unit: string | null; value: string | number | boolean | string[] };
type SourceFacts = { attributes?: SourceAttribute[]; material?: string; productionProcess?: string };

const attributeText = (value: SourceAttribute["value"], unit: string | null) => {
  const text = Array.isArray(value) ? value.join(", ") : typeof value === "boolean" ? value ? "Yes" : "No" : String(value);
  const suffix = unit?.trim();
  return suffix && !text.trim().toLocaleLowerCase().endsWith(` ${suffix.toLocaleLowerCase()}`) ? `${text} ${suffix}` : text;
};

/** Printine facts are presets for one merchant-owned attribute list, not separate editor fields. */
export function modelAttributePresets(source: SourceFacts): ModelDisplayAttribute[] {
  const attributes = (source.attributes ?? []).map((item) => ({
    code: item.code,
    label: item.label,
    value: attributeText(item.value, item.unit),
  }));
  const addFact = (value: string | undefined, code: string, label: string) => {
    if (!value?.trim() || attributes.some((item) => item.code === code || item.value === value)) return;
    attributes.push({ code, label, value: value.trim() });
  };
  addFact(source.material, "printine_material", "Material");
  addFact(source.productionProcess, "printine_production_process", "Production process");
  return attributes;
}
