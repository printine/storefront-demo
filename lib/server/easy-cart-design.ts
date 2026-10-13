import { easyDesignData, easyObjects, easyFieldOptions, easyTextOptions, easyFontChoices, canSetEasyBackground, type EasyPreviewContext } from "../easy-preview";
import { canonicalArtwork } from "./order-artworks";
import type { CustomizationOwner } from "./customization-drafts";
import type { DatabaseSync } from "node:sqlite";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const equal = (a: unknown, b: unknown) => canonicalArtwork(a) === canonicalArtwork(b);
const textKeys = new Set(["text", "label", "name", "title", "description", "hintText"]);

/** Persist portable same-origin asset paths, never trust an arbitrary host supplied by a shopper. */
function localResources(value: unknown, origin: string, key = "", depth = 0): unknown {
  if (depth > 128) throw new Error("The design nesting is invalid.");
  if (typeof value === "string" && !textKeys.has(key) && value.startsWith(`${origin}/api/store/`)) {
    const url = new URL(value); return url.pathname + url.search;
  }
  if (Array.isArray(value)) return value.map(item => localResources(item, origin, key, depth + 1));
  return record(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, localResources(item, origin, key, depth + 1)])) : value;
}

/** Validate against the actual saved customConfig, not the unrelated public fields/editable flags. */
export function validateEasyCartDesign(context: EasyPreviewContext, input: unknown, origin: string, owners: CustomizationOwner[], db: DatabaseSync) {
  const approved = easyDesignData(context.designReference.design_data);
  const submitted = easyDesignData(input);
  const data = localResources(submitted, origin) as typeof submitted;
  if (!equal(Object.keys(approved).sort(), Object.keys(data).sort())) throw new Error("The design areas changed.");
  const originalGeometry = ["left", "top", "width", "height", "scaleX", "scaleY", "angle", "cropX", "cropY", "skewX", "skewY"];
  const textGeometry = ["__baseWidth", "__baseHeight", "__basePadding", "__curvedCenterX", "__curvedCenterY", "__lastCurvedWidth", "__lastCurvedHeight", "__lastCurvedCenterX", "__lastCurvedCenterY", "radius", "spacing"];
  const imageOwned = (source: unknown) => {
    if (typeof source !== "string") return false;
    const id = /^\/api\/store\/customization-images\/([a-f0-9-]{36})$/.exec(source)?.[1];
    return Boolean(id && owners.some(owner => db.prepare("SELECT 1 FROM customization_images WHERE id=? AND owner_kind=? AND owner_id=?").get(id, owner.kind, owner.id)));
  };
  function nodes(before: unknown[], after: unknown[]) {
    if (before.length !== after.length) throw new Error("Design elements cannot be added or removed.");
    return after.map((raw, index) => {
      const original = before[index];
      if (!record(raw) || !record(original)) { if (!equal(raw, original)) throw new Error("Invalid design element."); return raw; }
      const result = { ...raw };
      const config = record(original.customConfig) ? original.customConfig : null;
      const type = typeof original.type === "string" ? original.type.toLowerCase() : "";
      const fieldType = type === "image" ? "image" : type.includes("text") ? "text" : null;
      const mutable = new Set<string>();
      const changed = (key: string) => !equal(original[key], result[key]);
      if (config && fieldType) {
        const field = { id: String(original.id || ""), placementId: "", areaName: "", label: "", type: fieldType, object: original, config,
          originalText: typeof original.text === "string" ? original.text : undefined } as const;
        if (fieldType === "text") {
          mutable.add("text");
          if (typeof result.text !== "string" || Number(config.maxCount) > 0 && result.text.length > Number(config.maxCount) ||
            easyFieldOptions(field).length && !easyTextOptions(field).includes(result.text)) throw new Error("Choose a configured text value.");
          const fonts = easyFontChoices(field);
          if (fonts.length) {
            const keys = ["fontFamily", "fontWeight", "fontStyle", "fontPath"];
            keys.forEach(key => mutable.add(key));
            if (keys.some(changed) && !fonts.some(font => Object.entries(font.patch).every(([key, value]) => equal(value, result[key])))) throw new Error("Choose a configured font.");
          }
        } else {
          ["src", "originSrc", "fullSizeSrc", "thumbnailScale"].forEach(key => mutable.add(key));
          if (["src", "originSrc", "fullSizeSrc"].some(changed)) {
            const options = easyFieldOptions(field);
            const option = options.find(option => option.value === result.src);
            if (options.length ? !option : !imageOwned(result.src)) throw new Error("Choose an approved image or upload your own photo.");
            if (result.originSrc !== result.src || result.fullSizeSrc !== undefined && result.fullSizeSrc !== (option?.fullSizeSrc || result.src)) throw new Error("Invalid image original.");
            if (changed("thumbnailScale") && !equal(result.thumbnailScale, option?.thumbnailScale)) throw new Error("Invalid image thumbnail scale.");
          }
        }
        if (original.sourceType === "svg" || fieldType === "text" && config.enableColor === true) {
          mutable.add("fill"); if (changed("fill") && (typeof result.fill !== "string" || !/^#[a-f0-9]{6}$/i.test(result.fill))) throw new Error("Choose a valid element color.");
        }
        const contentChanged = [...mutable].some(changed);
        if (config.moveable === true || fieldType === "text" && contentChanged || fieldType === "image" && ["src", "originSrc", "fullSizeSrc"].some(changed)) {
          originalGeometry.forEach(key => { mutable.add(key); if (changed(key) && (typeof result[key] !== "number" || !Number.isFinite(result[key]))) throw new Error("Invalid element geometry."); });
          if (fieldType === "text" && contentChanged) {
            textGeometry.forEach(key => { mutable.add(key); if (changed(key) && (typeof result[key] !== "number" || !Number.isFinite(result[key]))) throw new Error("Invalid text geometry."); });
            ["originX", "originY", "__semiTargetInfo", "__rawText"].forEach(key => mutable.add(key));
            mutable.add("__baseObjectCaching");
            if (changed("__baseObjectCaching") && typeof result.__baseObjectCaching !== "boolean") throw new Error("Invalid text cache metadata.");
            mutable.add("orientation");
            if (changed("orientation") && !["vertical", "horizontal"].includes(String(result.orientation))) throw new Error("Invalid text orientation.");
            if (changed("originX") && !["left", "center", "right"].includes(String(result.originX)) || changed("originY") && !["top", "center", "bottom"].includes(String(result.originY))) throw new Error("Invalid text origin.");
            if (changed("__rawText") && result.__rawText !== result.text) throw new Error("Invalid raw text.");
            if (changed("__semiTargetInfo") && (!record(result.__semiTargetInfo) || Object.values(result.__semiTargetInfo).some(value => typeof value !== "number" || !Number.isFinite(value)))) throw new Error("Invalid text fitting metadata.");
          }
        }
        if (config.moveable === true) ["flipX", "flipY"].forEach(key => { mutable.add(key); if (changed(key) && typeof result[key] !== "boolean") throw new Error("Invalid element flip."); });
      }
      if (Array.isArray(original.objects)) {
        if (!Array.isArray(result.objects)) throw new Error("The design group changed.");
        result.objects = nodes(original.objects, result.objects); mutable.add("objects");
      }
      for (const key of new Set([...Object.keys(original), ...Object.keys(result)])) {
        if (!mutable.has(key) && !equal(original[key], result[key])) throw new Error("A fixed design property changed.");
      }
      return result;
    });
  }
  for (const [id, original] of Object.entries(approved)) {
    const state = data[id];
    if (!equal(state.color, original.color) && (typeof state.color !== "string" || !canSetEasyBackground(context.designReference.background_customized, state.color))) throw new Error("Background changes are not configured.");
    state.objects = nodes(original.objects as unknown[], state.objects as unknown[]);
    for (const key of new Set([...Object.keys(original), ...Object.keys(state)])) {
      if (!["objects", "object", "color"].includes(key) && !equal(original[key], state[key])) throw new Error("The design area geometry changed.");
    }
    delete state.object;
  }
  // A synced control must remain synced across its actual target objects.
  const synced = new Map<string, { nodes: Row[]; changed: Set<string> }>();
  const originals = new Map<string, Row>();
  for (const [area, state] of Object.entries(approved)) for (const node of easyObjects(state.objects)) originals.set(`${area}:${String(node.id)}`, node);
  for (const [area, state] of Object.entries(data)) for (const node of easyObjects(state.objects)) {
    const config = record(node.customConfig) ? node.customConfig : null;
    if (!config?.syncKey) continue;
    const original = originals.get(`${area}:${String(node.id)}`);
    const group = synced.get(String(config.syncKey)) ?? { nodes: [], changed: new Set<string>() };
    group.nodes.push(node);
    for (const key of ["text", "fill", "fontFamily", "fontWeight", "fontStyle", "fontPath", "src", "originSrc", "fullSizeSrc"]) if (!equal(original?.[key], node[key])) group.changed.add(key);
    synced.set(String(config.syncKey), group);
  }
  for (const group of synced.values()) for (const key of group.changed) if (group.nodes.some(node => !equal(node[key], group.nodes[0][key]))) throw new Error("Synchronized elements must share the same values.");
  return data;
}
