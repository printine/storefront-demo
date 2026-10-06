import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Module } from "node:module";
import { resolve } from "node:path";
import ts from "typescript";

const file = resolve("lib/variant-bulk.ts");
const mod = new Module(file);
mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
const { applyVariantBulkEdit } = mod.exports;
function draft() {
  return {
    variants: ["a", "b", "c"].map((id, sortOrder) => ({ id, title: id, sku: `OLD-${id}`, sourceVariantId: `remote-${id}`, optionValues: { Size: id }, status: "active", sortOrder })),
    prices: { a: "10.00", b: "12.00", c: "14.00" }, comparePrices: { a: "", b: "", c: "" },
    modelPresentation: { productionDaysMin: 5, productionDaysMax: 7, sizeChart: ["a", "b", "c"].map(variantId => ({ variantId, lengthCm: 30, widthCm: 20, heightCm: 10, weightGrams: 410, volumeCm3: 6000 })) },
  };
}

test("a subset price edit leaves other prices, source mapping and original draft intact", () => {
  const before = draft(), frozen = structuredClone(before);
  const next = applyVariantBulkEdit(before, ["a", "c"], { field: "price", value: "29.9" });
  assert.deepEqual(next.prices, { a: "29.90", b: "12.00", c: "29.90" });
  assert.deepEqual(next.variants, frozen.variants);
  assert.deepEqual(before, frozen);
});
test("zero is retained while an explicit clear means unknown, and invalid compare prices fail atomically", () => {
  const before = draft();
  assert.equal(applyVariantBulkEdit(before, ["a"], { field: "price", value: "0" }).prices.a, "0.00");
  assert.equal(applyVariantBulkEdit(before, ["a"], { field: "price", value: null }).prices.a, "");
  for (const value of ["", "-1", "12.345", "1e3", "1000000.01"]) assert.throws(() => applyVariantBulkEdit(before, ["a", "b"], { field: "price", value }));
  assert.throws(() => applyVariantBulkEdit(before, ["a", "b"], { field: "compare", value: "11" }), /at least/);
  assert.deepEqual(before.comparePrices, { a: "", b: "", c: "" });
});
test("SKUs follow table order and cannot collide with an unselected variant", () => {
  const before = draft();
  const next = applyVariantBulkEdit(before, ["c", "a"], { field: "sku", prefix: "SHOE", start: 36 });
  assert.deepEqual(next.variants.map(v => v.sku), ["SHOE-036", "OLD-b", "SHOE-037"]);
  before.variants[1].sku = "shoe-036";
  assert.throws(() => applyVariantBulkEdit(before, ["a"], { field: "sku", prefix: "SHOE", start: 36 }), /conflict/);
  assert.throws(() => applyVariantBulkEdit(before, ["a"], { field: "sku", prefix: "BAD SKU", start: 1 }));
  assert.throws(() => applyVariantBulkEdit(before, ["a"], { field: "sku", prefix: "SHOE", start: 1.5 }));
});
test("packaging changes preserve unselected fields, source data and production time", () => {
  const before = draft(), snapshot = structuredClone(before);
  const next = applyVariantBulkEdit(before, ["a", "b"], { field: "packaging", values: { lengthCm: "40", weightGrams: null }, calculateVolume: true });
  assert.deepEqual(next.modelPresentation.sizeChart[0], { variantId: "a", lengthCm: 40, widthCm: 20, heightCm: 10, weightGrams: null, volumeCm3: 8000 });
  assert.deepEqual(next.modelPresentation.sizeChart[2], snapshot.modelPresentation.sizeChart[2]);
  assert.equal(next.modelPresentation.productionDaysMin, 5);
  assert.deepEqual(before, snapshot);
  assert.throws(() => applyVariantBulkEdit(before, ["a"], { field: "packaging", values: { weightGrams: "-1" }, calculateVolume: false }));
});
test("calculated volume stays unknown when dimensions are missing and rejects overflow", () => {
  const before = draft(); before.modelPresentation.sizeChart[0].heightCm = null;
  assert.equal(applyVariantBulkEdit(before, ["a"], { field: "packaging", values: {}, calculateVolume: true }).modelPresentation.sizeChart[0].volumeCm3, null);
  assert.throws(() => applyVariantBulkEdit(before, ["b"], { field: "packaging", values: { lengthCm: "1000000", widthCm: "1000000" }, calculateVolume: true }), /between/);
});
test("status only affects selected variants and stale or empty selections cannot apply", () => {
  const before = draft();
  assert.deepEqual(applyVariantBulkEdit(before, ["b"], { field: "status", value: "draft" }).variants.map(v => v.status), ["active", "draft", "active"]);
  for (const ids of [[], ["a", "deleted"]]) assert.throws(() => applyVariantBulkEdit(before, ids, { field: "status", value: "draft" }), /Select current/);
});
