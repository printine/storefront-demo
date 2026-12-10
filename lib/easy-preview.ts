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
  capabilities: { editable: boolean };
  customization: { fields: unknown[]; background?: boolean };
};
type Permission = "edit" | "font" | "color" | "replace" | "move" | "resize" | "rotate";
export type EasyDesignField = {
  id: string; placementId: string; areaName: string; type: "text" | "image" | "svg";
  label: string; object: Row; config: Row; originalText?: string;
  permissions: Partial<Record<Permission, boolean>>;
  linked?: { id: string; placementId: string }[];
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

const editablePermissions = {
  text: ["edit", "font", "color", "move", "resize", "rotate"],
  image: ["replace", "move", "resize", "rotate"],
  svg: ["color", "move", "resize", "rotate"],
} satisfies Record<EasyDesignField["type"], Permission[]>;

export function easyDesignFields(context: EasyPreviewContext, data = context.designReference.design_data, collapseLinked = true): EasyDesignField[] {
  if (context.capabilities?.editable !== true || !Array.isArray(context.customization?.fields)) return [];
  const fields: EasyDesignField[] = [];
  const seen = new Set<string>();
  for (const rule of context.customization.fields) {
    if (!record(rule) || typeof rule.layer_id !== "string" || typeof rule.placementId !== "string" ||
      typeof rule.label !== "string" || !record(rule.permissions) ||
      rule.type !== "text" && rule.type !== "image" && rule.type !== "svg") continue;
    const { type, placementId, layer_id: id } = rule;
    const matches = easyObjects(context.designReference.design_data[placementId]?.objects).filter(node => String(node.id) === id);
    if (seen.has(id) || matches.length !== 1) return [];
    seen.add(id);
    const object = matches[0];
    const name = String(object.type).toLowerCase();
    const kind = ["text", "i-text", "itext", "textbox", "advanced-i-text"].includes(name) ? "text" :
      object.sourceType === "svg" || object.clip ? "svg" : name === "image" ? "image" : null;
    if (kind !== type && !(kind === "svg" && type === "image")) return [];
    const flags = rule.permissions;
    const permissions = Object.fromEntries(editablePermissions[type].map(key => [key, flags[key] === true]));
    if (kind === "svg" && type === "image") permissions.replace = false;
    if (type === "text" && (!Number.isSafeInteger(rule.max_length) || Number(rule.max_length) < 1 || Number(rule.max_length) > 500)) permissions.edit = false;
    if (!Object.values(permissions).some(Boolean)) continue;
    const original = record(object.customConfig) ? object.customConfig : {};
    const config = {
      ...original,
      ...(type === "text" && permissions.edit ? { maxCount: rule.max_length } : { maxCount: undefined }),
      moveable: Boolean(permissions.move || permissions.resize || permissions.rotate),
    };
    const current = easyObjects(data[placementId]?.objects).find(item => String(item.id) === id) ?? object;
    const area = context.basePlate.areas.find(item => item.name === placementId);
    fields.push({
      id, type, label: rule.label, placementId, areaName: area?.display_name || placementId, object: current, config, permissions,
      originalText: typeof object.text === "string" ? object.text : undefined
    });
  }
  if (!collapseLinked) return fields;
  const groups = new Map<string, EasyDesignField>();
  for (const field of fields) {
    const key = easySyncKey(field) || JSON.stringify([field.placementId, field.id]);
    const existing = groups.get(key);
    if (existing) existing.linked?.push({ id: field.id, placementId: field.placementId });
    else groups.set(key, { ...field, linked: [{ id: field.id, placementId: field.placementId }] });
  }
  return [...groups.values()];
}

export function easySyncKey(field: EasyDesignField): string | null {
  if (typeof field.config.syncKey !== "string" || !field.config.syncKey) return null;
  return JSON.stringify([field.type, field.config.syncKey, field.permissions,
    field.config.maxCount, easyFieldOptions(field), easyFontChoices(field)]);
}

export function easyObjects(nodes: unknown): Row[] {
  return Array.isArray(nodes) ? nodes.filter(record).flatMap(node => [node, ...easyObjects(node.objects)]) : [];
}
export function easyFieldOptions(field: EasyDesignField): Row[] {
  return field.config.enableOption !== false && Array.isArray(field.config.options) ? field.config.options.filter(record) : [];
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
export function approvedEasyBackground(context: EasyPreviewContext | null | undefined) {
  return context?.capabilities?.editable === true && context.customization?.background === true ? context.designReference.background_customized : undefined;
}
export function easyFontChoices(field: EasyDesignField): { label: string; patch: Row }[] {
  if (!field.permissions.font || field.config.enableOptionalFont !== true || !Array.isArray(field.config.optionalFontList)) return [];
  return field.config.optionalFontList.filter(record).flatMap(font => {
    if (typeof font.family !== "string" || !Array.isArray(font.files)) return [];
    return font.files.filter(record).map(file => ({
      label: `${font.family} ${file.weight ?? ""} ${file.style ?? ""}`.trim(),
      patch: { fontFamily: font.family, fontWeight: file.weight, fontStyle: file.style, fontPath: file.url || "" }
    }));
  });
}
export function easyFieldTargets(data: EasyDesignData, field: EasyDesignField) {
  return (field.linked ?? [field]).flatMap(({ placementId, id }) => easyObjects(data[placementId]?.objects)
    .filter(object => String(object.id) === id).map(object => ({ placementId, object })));
}
/** Controls can only apply changes offered by the saved configuration. */
export function validateEasyDesignPatch(field: EasyDesignField, changes: Row): void {
  const options = easyFieldOptions(field);
  const fonts = easyFontChoices(field);
  const allowed = new Set<string>();
  if (field.type === "text") {
    if (field.permissions.edit) allowed.add("text");
    if (changes.text !== undefined && (typeof changes.text !== "string" ||
      Number(field.config.maxCount) > 0 && [...changes.text].length > Number(field.config.maxCount) ||
      options.length > 0 && !easyTextOptions(field).includes(String(changes.text)))) throw new Error("Choose a configured text option.");
    if (fonts.length) {
      ["fontFamily", "fontWeight", "fontStyle", "fontPath"].forEach(key => allowed.add(key));
      if ("fontFamily" in changes && !fonts.some(font => Object.keys(font.patch).every(key => font.patch[key] === changes[key]))) throw new Error("Choose a configured font.");
    }
  } else if (field.permissions.replace) {
    ["src", "originSrc", "fullSizeSrc", "thumbnailScale"].forEach(key => allowed.add(key));
    if ("src" in changes && (typeof changes.src !== "string" || !changes.src)) throw new Error("Choose an image.");
    if ("src" in changes && options.length && !options.some(option => option.value === changes.src)) throw new Error("Choose a configured image option.");
  }
  if (field.permissions.color) allowed.add("fill");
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
  const targets = new Set((field.linked ?? [field]).map(({ placementId, id }) => JSON.stringify([placementId, id])));
  const patch = (nodes: unknown[], placementId: string): unknown[] => nodes.map(node => !record(node) ? node :
    targets.has(JSON.stringify([placementId, String(node.id)]))
      ? { ...node, ...changes } : Array.isArray(node.objects) ? { ...node, objects: patch(node.objects, placementId) } : node);
  if (!data[field.placementId]) throw new Error("The design element is unavailable.");
  return Object.fromEntries(Object.entries(data).map(([placementId, state]) => {
    const rest = { ...state }; delete rest.object;
    return [placementId, { ...rest, objects: patch(Array.isArray(state.objects) ? state.objects : [], placementId) }];
  }));
}

export function easyInteractionView(view: Row, field: EasyDesignField): Row {
  const { permissions } = field;
  const objects = Array.isArray(view.objects) ? view.objects.map(node => {
    if (!record(node)) return node;
    const selected = String(node.id) === field.id;
    const original = record(node.customConfig) ? node.customConfig : {};
    return { ...node, customConfig: { ...original, moveable: selected },
      lockMovementX: !selected || !permissions.move, lockMovementY: !selected || !permissions.move,
      lockScalingX: !selected || !permissions.resize, lockScalingY: !selected || !permissions.resize,
      lockRotation: !selected || !permissions.rotate, lockScalingFlip: true };
  }) : [];
  return { ...view, objects };
}

export function mergeEasyInteraction(previous: Row, interaction: Row, field: EasyDesignField): Row {
  const before = record(previous.workspaceMetadata) ? previous.workspaceMetadata : null;
  const after = record(interaction.workspaceMetadata) ? interaction.workspaceMetadata : null;
  const ratio = before && after ? Math.min(Number(after.width) / Number(before.width), Number(after.height) / Number(before.height)) : 1;
  const convert = before && after && Number.isFinite(ratio) && ratio > 0;
  const incoming = easyObjects(interaction.objects).find(object => String(object.id) === field.id);
  if (!incoming) return previous;
  const patch = (nodes: unknown[]): unknown[] => nodes.map(node => {
    if (!record(node)) return node;
    if (String(node.id) !== field.id) return Array.isArray(node.objects) ? { ...node, objects: patch(node.objects) } : node;
    const result = { ...node };
    if (field.permissions.move && typeof incoming.left === "number" && typeof incoming.top === "number") {
      result.left = convert ? Number(before.centerX) + (incoming.left - Number(after.centerX)) / ratio : incoming.left;
      result.top = convert ? Number(before.centerY) + (incoming.top - Number(after.centerY)) / ratio : incoming.top;
    }
    if (field.permissions.resize && typeof incoming.scaleX === "number" && typeof incoming.scaleY === "number") {
      result.scaleX = incoming.scaleX / (convert ? ratio : 1);
      result.scaleY = incoming.scaleY / (convert ? ratio : 1);
    }
    if (field.permissions.rotate && typeof incoming.angle === "number") result.angle = incoming.angle;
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
