import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import ts from "typescript";

function load(file) {
  const mod = new Module(file), require = createRequire(file);
  mod.require = id => id.startsWith(".") ? load(resolve(dirname(file), `${id}.ts`)) : require(id);
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
  return mod.exports;
}
const helpers = load(resolve("lib/easy-preview.ts"));
const image = { id: "real-photo", type: "image", src: "/api/store/photo", left: 10, top: 20, width: 100, height: 200, scaleX: 2, scaleY: 2,
  customConfig: { name: "Portrait" } };
const imageRule = (layer_id, placementId, label, permissions = { replace: true }) => ({ layer_id, placementId, type: "image", label, permissions });
const textRule = (layer_id, placementId, label, max_length, permissions = { edit: true }) => ({ layer_id, placementId, type: "text", label, max_length, permissions });
const context = (editable = true) => ({ capabilities: { editable }, customization: { fields: [
  imageRule("real-photo", "front", "Portrait"),
] }, basePlate: { areas: [{ name: "front", display_name: "Front panel" }] },
designReference: { design_data: { front: { objects: [image] }, back: { objects: [] } } } });

test("image-only designs and empty faces are preserved without fabricated text or images", () => {
  const raw = { front: { objects: [image], workspaceMetadata: { width: 700, height: 800 } }, back: { objects: [], object: JSON.stringify({ objects: [image] }) } };
  const design = helpers.easyDesignData(raw);
  assert.equal(design.front.objects.length, 1);
  assert.equal(design.back.objects.length, 0);
  assert.deepEqual(design.front.workspaceMetadata, raw.front.workspaceMetadata);
  assert.deepEqual(Object.keys(helpers.printableEasyData(design)), ["front"]);
  assert.deepEqual(helpers.printableEasyData({ front: { objects: [] }, back: { objects: [] } }), {});
  assert.equal(helpers.printableEasyData({ front: { objects: [], color: "#ffffff" } }).front.color, "#ffffff");
});
test("only serialized legacy states are decoded when actual objects are absent", () => {
  assert.equal(helpers.easyDesignData({ front: { object: JSON.stringify({ objects: [image] }) } }).front.objects[0].id, "real-photo");
  assert.throws(() => helpers.easyDesignData({ front: {} }));
});
test("controls require authorized rules, a matching placement and an editable context", () => {
  const fields = helpers.easyDesignFields(context());
  assert.equal(fields.length, 1); assert.equal(fields[0].id, "real-photo");
  assert.equal(fields[0].areaName, "Front panel"); assert.equal(fields[0].config.name, "Portrait");
  const readonly = helpers.easyDesignFields(context(false));
  assert.deepEqual(readonly, []);
  const mismatched = context(); mismatched.customization.fields[0].layer_id = "photo_1";
  assert.deepEqual(helpers.easyDesignFields(mismatched), []);
  delete mismatched.customization; delete mismatched.capabilities;
  assert.deepEqual(helpers.easyDesignFields(mismatched), []);
  helpers.validateEasyDesignPatch(fields[0], { src: "https://shop.test/upload", originSrc: "https://shop.test/upload" });
  const duplicate = context(); duplicate.designReference.design_data.back.objects = [image];
  assert.equal(helpers.easyDesignFields(duplicate).length, 1);
  assert.equal(helpers.easyFieldTargets(duplicate.designReference.design_data, fields[0]).length, 1);
});
test("actual text data supplies its initial value; no text field is required", () => {
  const ctx = context(); ctx.designReference.design_data.front.objects = [{ id: "actual-name", type: "textbox", text: "Alice", fill: "#123abc", customConfig: { name: "Name", maxCount: 50, enableColor: true } }];
  ctx.customization.fields = [textRule("actual-name", "front", "Name", 50, { edit: true, color: true })];
  assert.deepEqual(helpers.easyInitialValues(helpers.easyDesignFields(ctx)), { "actual-name": { text: "Alice", color: "#123abc" } });
});
test("resource URLs become worker-compatible without changing the source document", () => {
  const raw = { src: "/api/store/photo", text: "/api/store/not-an-image", nested: { fontPath: "/api/store/font" }, object: JSON.stringify({ src: "/api/store/photo" }) };
  const result = helpers.absoluteEasyResources(raw, "https://shop.test");
  assert.equal(result.src, "https://shop.test/api/store/photo");
  assert.equal(result.nested.fontPath, "https://shop.test/api/store/font");
  assert.equal(JSON.parse(result.object).src, result.src);
  assert.equal(raw.src, "/api/store/photo");
  assert.equal(result.text, raw.text);
});
test("image replacement preserves its existing box, coordinates and empty sibling face", () => {
  const ctx = context(), field = helpers.easyDesignFields(ctx)[0];
  const patch = helpers.easyImagePatch(image, { imageUrl: "https://shop.test/new" }, 800, 800);
  const next = helpers.patchEasyObject(ctx.designReference.design_data, field, patch);
  const changed = next.front.objects[0];
  assert.equal(changed.left, 10); assert.equal(changed.top, 20);
  assert.equal(changed.width * changed.scaleX, 200); assert.equal(changed.height * changed.scaleY, 400);
  assert.equal(changed.originSrc, "https://shop.test/new");
  assert.equal(ctx.designReference.design_data.front.objects[0].src, "/api/store/photo");
  assert.equal(next.back.objects.length, 0);
});
test("saved options, original text and syncKey follow the original semi-preview rules", () => {
  const ctx = context();
  const original = { id: "title", type: "i-text", text: "Alice", customConfig: { name: "Name", syncKey: "shared", options: [{ value: "Bob" }, { value: "Alice" }], enableColor: true } };
  ctx.designReference.design_data.front.objects.push(original);
  ctx.designReference.design_data.back.objects = [{ ...original, id: "other-title" }, { id: "plain", type: "text", text: "Fixed" }];
  ctx.customization.fields.push(textRule("title", "front", "Name", 40, { edit: true, color: true }),
    textRule("other-title", "back", "Name", 40, { edit: true, color: true }));
  const edited = structuredClone(ctx.designReference.design_data); edited.front.objects[1].text = "Bob";
  const fields = helpers.easyDesignFields(ctx, edited);
  assert.equal(fields.length, 2); // No duplicated synchronized control, no control for a fixed object.
  const text = fields.find(field => field.id === "title");
  assert.deepEqual(helpers.easyTextOptions(text), ["Alice", "Bob"]);
  assert.equal(text.object.text, "Bob");
  helpers.validateEasyDesignPatch(text, { text: "Bob", fill: "#123abc" });
  assert.throws(() => helpers.validateEasyDesignPatch(text, { text: "Not a configured option" }));
  assert.throws(() => helpers.validateEasyDesignPatch(text, { left: 123 }));
  assert.equal(helpers.easyFieldTargets(edited, text).length, 2);
  const next = helpers.patchEasyObject(edited, text, { text: "Alice" });
  assert.equal(next.front.objects[1].text, "Alice"); assert.equal(next.back.objects[0].text, "Alice");
  assert.equal(next.back.objects[1].text, "Fixed");
});
test("groups reverse design-face order and sort image replacement before image choices and text", () => {
  const ctx = context();
  ctx.designReference.design_data.front.objects = [
    { id: "text", type: "text", text: "", customConfig: { maxCount: 10 } },
    { ...image, id: "choice", customConfig: { options: [{ value: "https://shop.test/choice" }] } }, image,
  ];
  ctx.designReference.design_data.back.objects = [{ ...image, id: "back-photo" }];
  ctx.customization.fields.push(textRule("text", "front", "Text", 10),
    imageRule("choice", "front", "Choice"), imageRule("back-photo", "back", "Back photo"));
  const groups = helpers.easyFieldGroups(helpers.easyDesignFields(ctx));
  assert.equal(groups[0][0].placementId, "back");
  assert.deepEqual(groups[1].map(field => field.id), ["real-photo", "choice", "text"]);
  assert.throws(() => helpers.validateEasyDesignPatch(groups[1][1], { src: "https://shop.test/not-configured" }));
  helpers.validateEasyDesignPatch(groups[1][1], { src: "https://shop.test/choice" });
  assert.throws(() => helpers.validateEasyDesignPatch(groups[1][2], { text: "12345678901" }));
});
test("existing text alone is not a configured text choice", () => {
  const field = { originalText: "Alice", type: "text", config: {}, permissions: { edit: true }, object: { text: "Alice" } };
  assert.deepEqual(helpers.easyTextOptions(field), []);
  helpers.validateEasyDesignPatch(field, { text: "Free input" });
  assert.deepEqual(helpers.easyTextOptions({ ...field, config: { options: [] } }), []);
  assert.deepEqual(helpers.easyTextOptions({ ...field, config: { options: [{ value: "Bob" }] } }), ["Alice", "Bob"]);
});
test("font and movement patches retain configuration and fixed artwork", () => {
  const ctx = context(); ctx.designReference.design_data.front.objects = [{ id: "text", type: "text", text: "", left: 10, top: 20, scaleX: 1, scaleY: 1,
    customConfig: { moveable: true, enableOptionalFont: true, optionalFontList: [
      { family: "A", files: [{ weight: 400, style: "normal", url: "https://shop.test/a.woff" }] },
      { family: "B", files: [{ weight: 400, style: "italic", url: "https://shop.test/b.woff" }] },
    ] } }, image];
  ctx.customization.fields = [textRule("text", "front", "Text", 50, { edit: true, font: true, move: true, resize: false })];
  const field = helpers.easyDesignFields(ctx)[0];
  const fonts = helpers.easyFontChoices(field); assert.equal(fonts.length, 2);
  helpers.validateEasyDesignPatch(field, fonts[1].patch);
  assert.throws(() => helpers.validateEasyDesignPatch(field, { ...fonts[1].patch, fontFamily: "Not configured" }));
  const previous = { ...ctx.designReference.design_data.front, workspaceMetadata: { width: 100, height: 100, centerX: 50, centerY: 50 } };
  const surface = helpers.easyInteractionView(previous, field);
  assert.equal(surface.objects[0].lockMovementX, false); assert.equal(surface.objects[0].lockScalingX, true);
  assert.equal(surface.objects[0].lockRotation, true); assert.equal(surface.objects[1].customConfig.moveable, false);
  assert.deepEqual(previous.objects[1], image);
  const interaction = { objects: [{ ...field.object, left: 140, top: 180, scaleX: 4, scaleY: 4 }, { ...image, src: "wrong", left: 999 }],
    workspaceMetadata: { width: 200, height: 200, centerX: 100, centerY: 100 } };
  const next = helpers.mergeEasyInteraction(previous, interaction, field);
  assert.equal(next.objects[0].left, 70); assert.equal(next.objects[0].top, 90); assert.equal(next.objects[0].scaleX, 1);
  assert.deepEqual(next.objects[0].customConfig, field.object.customConfig); assert.deepEqual(next.objects[1], image);
});
test("background palette allows custom colors only when enabled, including clear and short preset hex", () => {
  const config = { enable: true, palette: true, colors: ["#00F"] };
  assert.equal(helpers.canSetEasyBackground(config, "#123abc"), true);
  assert.equal(helpers.canSetEasyBackground(config, ""), true);
  assert.equal(helpers.canSetEasyBackground({ ...config, palette: false }, "#123abc"), false);
  assert.equal(helpers.canSetEasyBackground({ ...config, palette: false }, "#0000ff"), true);
  assert.equal(helpers.canSetEasyBackground({ ...config, enable: false }, "#00F"), false);
  assert.equal(helpers.canSetEasyBackground(config, "url(private)"), false);
  assert.equal(helpers.easyPickerColor("#00F"), "#0000ff");
  assert.equal(helpers.easyPickerColor("#123ABC"), "#123abc");
  assert.equal(helpers.easyPickerColor(""), "#000000");
});
