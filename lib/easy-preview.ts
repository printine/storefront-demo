import type { BasePlate } from "@printine/pod-editor";
import type { EasyCustomizationValue } from "./easy-customization";

type Row = Record<string, unknown>;
export type EasyDesignData = Record<string, Row>;
export type EasyPreviewContext = {
  workId: string; revision: number; modelId: string; modelVersion: number;
  modelVariantId?: string | null;
  store: { productId: string; variantId: string }; basePlate: BasePlate;
  previewViews: { viewId: string; renderId: number; name: string }[];
  designReference: { design_data: EasyDesignData; background_customized?: Row };
};
export type EasyDesignField = {
  id: string; placementId: string; areaName: string; type: "text" | "image";
  label: string; object: Row; config: Row; originalText?: string;
};
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Host proxies stay same-origin; workers require absolute image/font URLs. */
export function absoluteEasyResources<T>(value: T, origin: string, key = ""): T {
  if (typeof value === "string" && value.startsWith("/api/store/") && !["text", "label", "name", "title", "description", "hintText"].includes(key)) return new URL(value, origin).href as T;
  if (Array.isArray(value)) return value.map(child => absoluteEasyResources(child, origin, key)) as T;
  if (!record(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key,
    key === "object" && typeof child === "string" && child.trim().startsWith("{")
      ? JSON.stringify(absoluteEasyResources(JSON.parse(child), origin)) : absoluteEasyResources(child, origin, key)])) as T;
}

/** Explicit empty objects are authoritative; never replace them with a saved object string. */
export function easyDesignData(value: unknown): EasyDesignData {
  if (!record(value)) throw new Error("The approved design data is unavailable.");
  return Object.fromEntries(Object.entries(value).map(([id, raw]) => {
    if (!record(raw)) throw new Error("The approved design area is invalid.");
    let state = raw;
    if (!Array.isArray(raw.objects) && typeof raw.object === "string") {
      const saved: unknown = JSON.parse(raw.object);
      if (record(saved)) state = { ...raw, ...saved };
    }
    if (!Array.isArray(state.objects)) throw new Error("The approved design objects are unavailable.");
    return [id, { ...state, objects: state.objects }];
  }));
}

export function printableEasyData(data: EasyDesignData): EasyDesignData {
  return Object.fromEntries(Object.entries(data).filter(([, state]) =>
    Array.isArray(state.objects) && state.objects.length > 0 || typeof state.color === "string" && Boolean(state.color)));
}

/** Match Designer Center: saved customConfig defines controls, independently of public rule fields. */
export function easyDesignFields(context: EasyPreviewContext, data = context.designReference.design_data): EasyDesignField[] {
  const candidates: { placementId: string; object: Row }[] = [];
  const visit = (nodes: unknown, placementId: string) => {
    if (!Array.isArray(nodes)) return;
    for (const object of nodes) if (record(object)) { candidates.push({ placementId, object }); visit(object.objects, placementId); }
  };
  for (const [id, state] of Object.entries(context.designReference.design_data)) visit(state.objects, id);
  const fields: EasyDesignField[] = [];
  const synced = new Set<string>();
  for (const { placementId, object } of candidates) {
    if (typeof object.id !== "string" || !record(object.customConfig) || typeof object.type !== "string") continue;
    const type = object.type === "image" ? "image" : object.type.toLowerCase().includes("text") ? "text" : null;
    if (!type) continue;
    const config = object.customConfig;
    if (config.syncKey) {
      const key = String(config.syncKey);
      if (synced.has(key)) continue;
      synced.add(key);
    }
    const current = easyObjects(data[placementId]?.objects).find(item => item.id === object.id) ?? object;
    const area = context.basePlate.areas.find(item => item.name === placementId);
    fields.push({
      id: object.id, type, label: String(config.name || object.name || object.text || "Custom element"),
      placementId, areaName: area?.display_name || placementId, object: current, config,
      originalText: typeof object.text === "string" ? object.text : undefined
    });
  }
  return fields;
}

export function easyObjects(nodes: unknown): Row[] {
  return Array.isArray(nodes) ? nodes.filter(record).flatMap(node => [node, ...easyObjects(node.objects)]) : [];
}
export function easyFieldOptions(field: EasyDesignField): Row[] {
  return Array.isArray(field.config.options) ? field.config.options.filter(record) : [];
}
export function easyTextOptions(field: EasyDesignField): string[] {
  const configured = easyFieldOptions(field).filter(option => typeof option.value === 'string');
  if (!configured.length) return [];
  return [...new Set([field.originalText, ...configured.map(option => String(option.value))]
    .filter((value): value is string => Boolean(value)))];
}
export function easyFieldGroups(fields: EasyDesignField[]) {
  const groups = new Map<string, EasyDesignField[]>();
  for (const field of fields) groups.set(field.placementId, [...(groups.get(field.placementId) ?? []), field]);
  const order = (field: EasyDesignField) => field.type !== "image" ? 2 : easyFieldOptions(field).length ? 1 : 0;
  return [...groups.values()].reverse().map(group => [...group].sort((a, b) => order(a) - order(b)));
}
export function easyBackgroundSettings(value: unknown) {
  const config = record(value) ? value : {};
  return {
    enabled: config.enable === true, custom: config.palette === true,
    colors: Array.isArray(config.colors) ? config.colors.filter((color): color is string => typeof color === "string") : []
  };
}
export function easyPickerColor(value: unknown): string {
  if (typeof value !== "string") return "#000000";
  if (/^#[a-f0-9]{3}$/i.test(value)) return `#${value.slice(1).split("").map(char => char + char).join("")}`.toLowerCase();
  return /^#[a-f0-9]{6}$/i.test(value) ? value.toLowerCase() : "#000000";
}
export function canSetEasyBackground(config: unknown, color: string): boolean {
  const settings = easyBackgroundSettings(config);
  return settings.enabled && (color === "" || /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(color) &&
    (settings.custom || settings.colors.some(preset => easyPickerColor(preset) === easyPickerColor(color))));
}
export function easyFontChoices(field: EasyDesignField): { label: string; patch: Row }[] {
  if (field.config.enableOptionalFont !== true || !Array.isArray(field.config.optionalFontList)) return [];
  return field.config.optionalFontList.filter(record).flatMap(font => {
    if (typeof font.family !== "string" || !Array.isArray(font.files)) return [];
    return font.files.filter(record).map(file => ({
      label: `${font.family} ${file.weight ?? ""} ${file.style ?? ""}`.trim(),
      patch: { fontFamily: font.family, fontWeight: file.weight, fontStyle: file.style, fontPath: file.url || "" }
    }));
  });
}
export function easyFieldTargets(data: EasyDesignData, field: EasyDesignField) {
  return Object.entries(data).flatMap(([placementId, state]) => easyObjects(state.objects)
    .filter(object => placementId === field.placementId && object.id === field.id ||
      field.config.syncKey && record(object.customConfig) && object.customConfig.syncKey === field.config.syncKey)
    .map(object => ({ placementId, object })));
}
/** Controls can only apply changes offered by the saved configuration. */
export function validateEasyDesignPatch(field: EasyDesignField, changes: Row): void {
  const options = easyFieldOptions(field);
  const fonts = easyFontChoices(field);
  const allowed = new Set<string>();
  if (field.type === "text") {
    allowed.add("text");
    if (changes.text !== undefined && (typeof changes.text !== "string" ||
      Number(field.config.maxCount) > 0 && changes.text.length > Number(field.config.maxCount) ||
      options.length > 0 && !easyTextOptions(field).includes(String(changes.text)))) throw new Error("Choose a configured text option.");
    if (fonts.length) {
      ["fontFamily", "fontWeight", "fontStyle", "fontPath"].forEach(key => allowed.add(key));
      if ("fontFamily" in changes && !fonts.some(font => Object.keys(font.patch).every(key => font.patch[key] === changes[key]))) throw new Error("Choose a configured font.");
    }
  } else {
    ["src", "originSrc", "fullSizeSrc", "thumbnailScale"].forEach(key => allowed.add(key));
    if ("src" in changes && (typeof changes.src !== "string" || !changes.src)) throw new Error("Choose an image.");
    if ("src" in changes && options.length && !options.some(option => option.value === changes.src)) throw new Error("Choose a configured image option.");
  }
  if (field.object.sourceType === "svg" || field.type === "text" && field.config.enableColor === true) allowed.add("fill");
  if ("fill" in changes && (typeof changes.fill !== "string" || !/^#[a-f0-9]{6}$/i.test(changes.fill))) throw new Error("Choose a valid color.");
  if (Object.keys(changes).some(key => !allowed.has(key))) throw new Error("This change is not configured for the element.");
}

export function easyInitialValues(fields: EasyDesignField[]) {
  return Object.fromEntries(fields.map(field => [field.id, {
    ...(typeof field.object.text === "string" ? { text: field.object.text } : {}),
    ...(typeof field.object.fill === "string" && /^#[a-f0-9]{6}$/i.test(field.object.fill) ? { color: field.object.fill } : {}),
    ...(typeof field.object.src === "string" ? { imageUrl: field.object.src } : {}),
  }]));
}

export function patchEasyObject(data: EasyDesignData, field: EasyDesignField, changes: Row): EasyDesignData {
  const patch = (nodes: unknown[], placementId: string): unknown[] => nodes.map(node => !record(node) ? node :
    placementId === field.placementId && node.id === field.id || field.config.syncKey && record(node.customConfig) && node.customConfig.syncKey === field.config.syncKey
      ? { ...node, ...changes } : Array.isArray(node.objects) ? { ...node, objects: patch(node.objects, placementId) } : node);
  if (!data[field.placementId]) throw new Error("The design element is unavailable.");
  return Object.fromEntries(Object.entries(data).map(([placementId, state]) => {
    const rest = { ...state }; delete rest.object;
    return [placementId, { ...rest, objects: patch(Array.isArray(state.objects) ? state.objects : [], placementId) }];
  }));
}

export function mergeEasyInteraction(previous: Row, interaction: Row): Row {
  const before = record(previous.workspaceMetadata) ? previous.workspaceMetadata : null;
  const after = record(interaction.workspaceMetadata) ? interaction.workspaceMetadata : null;
  const ratio = before && after ? Math.min(Number(after.width) / Number(before.width), Number(after.height) / Number(before.height)) : 1;
  const convert = before && after && Number.isFinite(ratio) && ratio > 0;
  const incoming = new Map(easyObjects(interaction.objects).map(object => [object.id, object]));
  const transforms = ["left", "top", "scaleX", "scaleY", "angle", "flipX", "flipY", "skewX", "skewY"];
  const patch = (nodes: unknown[]): unknown[] => nodes.map(node => {
    if (!record(node)) return node;
    const moved = incoming.get(node.id);
    if (!moved || !record(node.customConfig) || node.customConfig.moveable !== true) return node;
    const result = { ...node };
    for (const key of transforms) if (moved[key] !== undefined) result[key] = moved[key];
    if (convert) {
      result.left = Number(before.centerX) + (Number(result.left) - Number(after.centerX)) / ratio;
      result.top = Number(before.centerY) + (Number(result.top) - Number(after.centerY)) / ratio;
      result.scaleX = Number(result.scaleX) / ratio; result.scaleY = Number(result.scaleY) / ratio;
    }
    return result;
  });
  const rest = { ...previous }; delete rest.object;
  return { ...rest, objects: patch(Array.isArray(previous.objects) ? previous.objects : []) };
}

/** Replace the pixels inside the existing image box without moving its geometry. */
export function easyImagePatch(object: Row, value: EasyCustomizationValue, width: number, height: number): Row {
  const boxWidth = Number(object.width) * Math.abs(Number(object.scaleX ?? 1));
  const boxHeight = Number(object.height) * Math.abs(Number(object.scaleY ?? 1));
  if (![width, height, boxWidth, boxHeight].every(n => Number.isFinite(n) && n > 0)) throw new Error("The image dimensions are invalid.");
  const scale = Math.max(boxWidth / width, boxHeight / height);
  return {
    src: value.imageUrl, originSrc: value.imageUrl, fullSizeSrc: value.imageUrl,
    width: boxWidth / scale, height: boxHeight / scale,
    scaleX: scale * Math.sign(Number(object.scaleX ?? 1)), scaleY: scale * Math.sign(Number(object.scaleY ?? 1)),
    cropX: (width - boxWidth / scale) / 2, cropY: (height - boxHeight / scale) / 2
  };
}
