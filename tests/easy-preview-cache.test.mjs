import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function cacheRuntime(maxBytes, maxViews) {
  let sequence = 0;
  const revoked = [], exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync("lib/easy-preview-cache.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL: {
    createObjectURL: () => `blob:${++sequence}`, revokeObjectURL: url => revoked.push(url),
  } });
  return { cache: new exports.EasyPreviewCache(maxBytes, maxViews), slot: exports.easyPreviewSlot, revoked };
}

test("view cache reuses the current version while retaining stale thumbnails without calling them latest", () => {
  const { cache, slot, revoked } = cacheRuntime();
  const front = slot("sku", "white", "front"), back = slot("sku", "white", "back");
  const first = cache.set(front, 1, new Blob(["front"]));
  const second = cache.set(back, 1, new Blob(["back"]));
  assert.equal(cache.latest(front, 1), first);
  assert.equal(cache.latest(back, 1), second);
  assert.equal(cache.latest(front, 2), undefined);
  assert.equal(cache.get(front), first, "keep previous image visible while its latest revision renders");
  const updated = cache.set(front, 2, new Blob(["new front"]));
  assert.equal(cache.latest(front, 2), updated);
  assert.equal(cache.latest(back, 2), undefined, "unselected back view is stale, not silently treated as updated");
  assert.equal(cache.get(back), second, "rendering front must not erase other thumbnails");
  assert.deepEqual(revoked, [first.url]);
  assert.notEqual(slot("sku", "black", "front"), front);
  assert.notEqual(slot("other", "white", "front"), front);
  cache.clear();
  assert.equal(cache.get(front), undefined);
  assert.equal(revoked.length, 3);
});

test("encoded preview cache evicts least recently selected views by byte/count limits, retaining the current result", () => {
  const { cache, revoked } = cacheRuntime(6, 2);
  cache.set("front", 1, new Blob(["xxx"]));
  const back = cache.set("back", 1, new Blob(["xxx"]));
  cache.touch("front");
  cache.set("side", 1, new Blob(["xxx"]));
  assert.equal(cache.get("back"), undefined);
  assert.ok(cache.get("front")); assert.ok(cache.get("side"));
  assert.deepEqual(revoked, [back.url]);
  cache.set("large", 1, new Blob(["123456789"]));
  assert.equal(cache.get("front"), undefined); assert.equal(cache.get("side"), undefined);
  assert.ok(cache.latest("large", 1));
});
