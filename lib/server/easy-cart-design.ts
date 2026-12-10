import { approvedEasyBackground, easyDesignData, easyDesignFields, easyObjects, easyFieldOptions, easyFontChoices, easySyncKey, easyTextOptions, canSetEasyBackground, type EasyPreviewContext } from "../easy-preview";
import { canonicalArtwork } from "./order-artworks";
import type { CustomizationOwner } from "./customization-drafts";
import type { DatabaseSync } from "node:sqlite";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const equal = (a: unknown, b: unknown) => canonicalArtwork(a) === canonicalArtwork(b);
const textKeys = new Set(["text", "label", "name", "title", "description", "hintText"]);
const imageKeys = ["src", "originSrc", "fullSizeSrc", "thumbnailScale"];
const fontKeys = ["fontFamily", "fontWeight", "fontStyle", "fontPath"];
const measurable = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e6;
const near = (a: number, b: number, tolerance = 0.02) => Math.abs(a - b) <= tolerance;
const layerKey = (area: string, id: unknown) => JSON.stringify([area, String(id)]);

function dimensions(node: Row, sx: number, sy: number): [number, number] {
  const stroke = Number(node.strokeWidth ?? 1);
  const before = node.strokeUniform ? 0 : stroke;
  const after = node.strokeUniform ? stroke : 0;
  const skewX = Math.tan(Number(node.skewX ?? 0) * Math.PI / 180);
  const skewY = Math.tan(Number(node.skewY ?? 0) * Math.PI / 180);
  const width = Number(node.width ?? 0) + before, height = Number(node.height ?? 0) + before;
  return [Math.abs(sx * (1 + skewX * skewY)) * width + Math.abs(sx * skewX) * height + after,
    Math.abs(sy * skewY) * width + sy * height + after];
}

function center(node: Row): [number, number] {
  const angle = Number(node.angle ?? 0) * Math.PI / 180;
  const [width, height] = dimensions(node, Math.abs(Number(node.scaleX ?? 1)), Math.abs(Number(node.scaleY ?? 1)));
  const dx = (typeof node.originX === "number" ? 0.5 - node.originX : node.originX === "center" ? 0 : node.originX === "right" ? -0.5 : 0.5) * width;
  const dy = (typeof node.originY === "number" ? 0.5 - node.originY : node.originY === "center" ? 0 : node.originY === "bottom" ? -0.5 : 0.5) * height;
  return [Number(node.left) + dx * Math.cos(angle) - dy * Math.sin(angle),
    Number(node.top) + dx * Math.sin(angle) + dy * Math.cos(angle)];
}

function validateFittedText(original: Row, result: Row, config: Row, fixedPosition: boolean, fixedScale: boolean) {
  const [x, y] = center(original);
  const [nextX, nextY] = center(result);
  const width = Number(config.originalWidth), height = Number(config.originalHeight);
  const fitted = config.moveable !== true && width > 0 && height > 0;
  const centerMoved = !near(x, nextX, 0.5) || !near(y, nextY, 0.5);
  if (fixedPosition && centerMoved && (fitted || !equal(original.left, result.left) || !equal(original.top, result.top))) {
    throw new Error("The locked text position changed.");
  }
  const info = result.__semiTargetInfo;
  if (!equal(original.__semiTargetInfo, info)) {
    const keys = ["width", "height", "centerX", "centerY", "signX", "signY"];
    if (!fitted || !record(info) || Object.keys(info).length !== keys.length || keys.some(key => !measurable(info[key])) ||
      !near(Number(info.width), width) || !near(Number(info.height), height) ||
      !near(Number(info.centerX), x, 0.5) || !near(Number(info.centerY), y, 0.5) ||
      Number(info.signX) !== Math.sign(Number(original.scaleX ?? 1)) || Number(info.signY) !== Math.sign(Number(original.scaleY ?? 1))) {
      throw new Error("Invalid text fitting metadata.");
    }
  }
  const sizeChanged = !equal(original.width, result.width) || !equal(original.height, result.height);
  const scaleChanged = !equal(original.scaleX, result.scaleX) || !equal(original.scaleY, result.scaleY);
  if (fixedScale && (scaleChanged || fitted && sizeChanged)) {
    // SDK 0.1.19 fits using Fabric's rotated unit-scale bounding rectangle.
    const [measuredWidth, measuredHeight] = dimensions(result, 1, 1);
    const angle = Number(result.angle ?? 0) * Math.PI / 180;
    const cosine = Math.abs(Math.cos(angle)), sine = Math.abs(Math.sin(angle));
    const expected = Math.min(width / Math.max(1, measuredWidth * cosine + measuredHeight * sine),
      height / Math.max(1, measuredWidth * sine + measuredHeight * cosine));
    const tolerance = Math.max(0.0001, expected * 0.003);
    if (!fitted || !near(Math.abs(Number(result.scaleX ?? 1)), expected, tolerance) || !near(Math.abs(Number(result.scaleY ?? 1)), expected, tolerance)) {
      throw new Error("The locked text scale changed.");
    }
  }
}

/** Persist portable same-origin asset paths, never trust an arbitrary host supplied by a shopper. */
function localResources(value: unknown, origin: string, key = "", depth = 0): unknown {
  if (depth > 128) throw new Error("The design nesting is invalid.");
  if (typeof value === "string" && !textKeys.has(key) && value.startsWith(`${origin}/api/store/`)) {
    const url = new URL(value); return url.pathname + url.search;
  }
  if (Array.isArray(value)) return value.map(item => localResources(item, origin, key, depth + 1));
  return record(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, localResources(item, origin, key, depth + 1)])) : value;
}

/** Validate the submitted Fabric document against the authorized frozen revision. */
export function validateEasyCartDesign(context: EasyPreviewContext, input: unknown, origin: string, owners: CustomizationOwner[], db: DatabaseSync) {
  const approved = easyDesignData(context.designReference.design_data);
  const fields = easyDesignFields(context, approved, false);
  const background = approvedEasyBackground(context);
  if (!fields.length && !background) throw new Error("The approved work has no configured editable fields.");
  const rules = new Map(fields.map(field => [layerKey(field.placementId, field.id), field]));
  const submitted = easyDesignData(input);
  const data = localResources(submitted, origin) as typeof submitted;
  if (!equal(Object.keys(approved).sort(), Object.keys(data).sort())) throw new Error("The design areas changed.");
  const textGeometry = ["__baseWidth", "__baseHeight", "__basePadding", "__curvedCenterX", "__curvedCenterY", "__lastCurvedWidth", "__lastCurvedHeight", "__lastCurvedCenterX", "__lastCurvedCenterY"];
  const imageOwned = (source: unknown) => {
    if (typeof source !== "string") return false;
    const id = /^\/api\/store\/customization-images\/([a-f0-9-]{36})$/.exec(source)?.[1];
    return Boolean(id && owners.some(owner => db.prepare("SELECT 1 FROM customization_images WHERE id=? AND owner_kind=? AND owner_id=?").get(id, owner.kind, owner.id)));
  };
  function nodes(area: string, before: unknown[], after: unknown[]) {
    if (before.length !== after.length) throw new Error("Design elements cannot be added or removed.");
    return after.map((raw, index) => {
      const original = before[index];
      if (!record(raw) || !record(original)) { if (!equal(raw, original)) throw new Error("Invalid design element."); return raw; }
      const result = { ...raw };
      const field = rules.get(layerKey(area, original.id));
      const mutable = new Set<string>();
      const changed = (key: string) => !equal(original[key], result[key]);
      if (field) {
        const { permissions, config } = field;
        const numbers = (keys: string[]) => keys.forEach(key => {
          mutable.add(key);
          if (changed(key) && !measurable(result[key])) throw new Error("Invalid element geometry.");
        });
        if (permissions.edit) {
          mutable.add("text");
          if (changed("text") && (typeof result.text !== "string" || [...result.text].length > Number(config.maxCount) ||
            easyFieldOptions(field).length && !easyTextOptions(field).includes(result.text))) throw new Error("Choose a configured text value.");
        }
        if (permissions.font) {
          fontKeys.forEach(key => mutable.add(key));
          if (fontKeys.some(changed) && !easyFontChoices(field).some(font => Object.entries(font.patch).every(([key, value]) => equal(value, result[key])))) {
            throw new Error("Choose a configured font.");
          }
        }
        if (permissions.replace && imageKeys.some(changed)) {
          const options = easyFieldOptions(field);
          const option = options.find(option => option.value === result.src);
          if (options.length ? !option : !imageOwned(result.src)) throw new Error("Choose an approved image or upload your own photo.");
          if (result.originSrc !== result.src || result.fullSizeSrc !== undefined && result.fullSizeSrc !== (option?.fullSizeSrc || result.src)) throw new Error("Invalid image original.");
          if (changed("thumbnailScale") && !equal(result.thumbnailScale, option?.thumbnailScale)) throw new Error("Invalid image thumbnail scale.");
          imageKeys.forEach(key => mutable.add(key));
          const crop = ["width", "height", "cropX", "cropY", "scaleX", "scaleY"];
          if (!option && crop.some(changed)) {
            numbers(crop);
            const [w, h, x, y, sx, sy] = crop.map(key => Number(result[key]));
            const originalWidth = Number(original.width) * Math.abs(Number(original.scaleX ?? 1));
            const originalHeight = Number(original.height) * Math.abs(Number(original.scaleY ?? 1));
            if (!(w > 0 && h > 0 && x >= 0 && y >= 0 && Math.min(x, y) <= 0.02) ||
              !permissions.resize && (!near(w * Math.abs(sx), originalWidth) || !near(h * Math.abs(sy), originalHeight))) {
              throw new Error("The replacement image must fit its design box.");
            }
          }
        }
        if (permissions.color) {
          mutable.add("fill"); if (changed("fill") && (typeof result.fill !== "string" || !/^#[a-f0-9]{6}$/i.test(result.fill))) throw new Error("Choose a valid element color.");
        }
        if (field.type === "text" && (permissions.edit && changed("text") || permissions.font && fontKeys.some(changed))) {
          numbers([...textGeometry, "left", "top", "width", "height", "scaleX", "scaleY"]);
          ["__semiTargetInfo", "__rawText", "__baseObjectCaching"].forEach(key => mutable.add(key));
          if (changed("__baseObjectCaching") && typeof result.__baseObjectCaching !== "boolean") throw new Error("Invalid text cache metadata.");
          if (changed("__rawText") && result.__rawText !== result.text) throw new Error("Invalid raw text.");
          validateFittedText(original, result, config, !permissions.move, !permissions.resize);
        }
        if (permissions.move) numbers(["left", "top"]);
        if (permissions.resize) numbers(["scaleX", "scaleY"]);
        if (permissions.rotate) numbers(["angle"]);
        for (const key of ["scaleX", "scaleY"]) {
          if (changed(key) && Math.sign(Number(original[key] ?? 1)) !== Math.sign(Number(result[key]))) throw new Error("Elements cannot be flipped.");
        }
      }
      if (Array.isArray(original.objects)) {
        if (!Array.isArray(result.objects)) throw new Error("The design group changed.");
        result.objects = nodes(area, original.objects, result.objects); mutable.add("objects");
      }
      for (const key of new Set([...Object.keys(original), ...Object.keys(result)])) {
        if (!mutable.has(key) && !equal(original[key], result[key])) throw new Error("A fixed design property changed.");
      }
      return result;
    });
  }
  for (const [id, original] of Object.entries(approved)) {
    const state = data[id];
    if (!equal(state.color, original.color) && (typeof state.color !== "string" || !canSetEasyBackground(background, state.color))) throw new Error("Background changes are not configured.");
    state.objects = nodes(id, original.objects as unknown[], state.objects as unknown[]);
    for (const key of new Set([...Object.keys(original), ...Object.keys(state)])) {
      if (!["objects", "object", "color"].includes(key) && !equal(original[key], state[key])) throw new Error("The design area geometry changed.");
    }
    delete state.object;
  }
  // A synced control must remain synced across its actual target objects.
  const synced = new Map<string, { nodes: Row[]; changed: Set<string> }>();
  for (const [area, state] of Object.entries(data)) for (const node of easyObjects(state.objects)) {
    const field = rules.get(layerKey(area, node.id));
    const key = field && easySyncKey(field);
    if (!key) continue;
    const group = synced.get(key) ?? { nodes: [], changed: new Set<string>() };
    group.nodes.push(node);
    for (const property of ["text", "fill", ...fontKeys, ...imageKeys]) if (!equal(field.object[property], node[property])) group.changed.add(property);
    synced.set(key, group);
  }
  for (const group of synced.values()) for (const key of group.changed) if (group.nodes.some(node => !equal(node[key], group.nodes[0][key]))) throw new Error("Synchronized elements must share the same values.");
  return data;
}
