import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createModelVersionFixture } from "./helpers/model-version-fixture.mjs";

test("Full Custom prefers the guided editor SVG through the versioned same-origin proxy", async t => {
  const f = createModelVersionFixture(t);
  const manifest = f.state.versions[2];
  Object.assign(manifest.placements[0], { maskAssetId: "mask", editorAssetId: "editor" });
  manifest.assetFiles = { mask: { fileName: "mask.svg" }, editor: { fileName: "editor.svg" } };
  const context = await f.context.customizationContext("product", "variant", true);
  const result = f.context.customizationBasePlate(context);
  assert.equal(result.areas[0].image, "/api/store/customization-model-assets/product/editor/editor.svg?variant=variant&version=2");
  assert.equal(result.areas[0].width, 1600); assert.equal(result.areas[0].height, 800);
  assert.equal(context.manifest.placements[0].maskAssetId, "mask");
  assert.equal(f.context.manifestAsset(context, "editor", "editor.svg"), true);
  assert.equal(f.context.manifestAsset(context, "editor", "other.svg"), false);
  assert.ok(f.state.requests.some(path => path.endsWith("/manifest?version=2")));
});

test("the Full Custom context route returns the guided URL and a controlled error for missing guides", async t => {
  const f = createModelVersionFixture(t);
  const manifest = f.state.versions[2];
  Object.assign(manifest.placements[0], { maskAssetId: "mask", editorAssetId: "editor" });
  manifest.assetFiles = { mask: { fileName: "mask.svg" }, editor: { fileName: "editor.svg" } };
  const route = f.load(resolve("app/api/store/customization-context/route.ts"));
  const request = { nextUrl: new URL("https://shop.invalid/api/store/customization-context?productId=product&variantId=variant") };
  const good = await route.GET(request); assert.equal(good.status, 200);
  assert.match((await good.json()).basePlate.areas[0].image, /\/editor\/editor\.svg\?variant=variant&version=2$/);
  const context = await f.context.customizationContext("product", "variant");
  delete context.manifest.assetFiles.editor;
  const missing = await route.GET(request); assert.equal(missing.status, 409);
  assert.match(JSON.stringify(await missing.json()), /print-area SVG/);
});

test("legacy Full Custom keeps the pure mask fallback; configured missing editor files fail closed", async t => {
  const f = createModelVersionFixture(t);
  const manifest = f.state.versions[2];
  Object.assign(manifest.placements[0], { maskAssetId: "mask" });
  manifest.assetFiles = { mask: { fileName: "mask.svg" } };
  const context = await f.context.customizationContext("product", "variant", true);
  assert.match(f.context.customizationBasePlate(context).areas[0].image, /\/mask\/mask\.svg\?variant=variant&version=2$/);
  context.manifest.placements[0].editorAssetId = "missing";
  assert.throws(() => f.context.customizationBasePlate(context), /print-area SVG/);
});
