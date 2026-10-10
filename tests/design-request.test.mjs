import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Module, createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { gzipSync } from "node:zlib";
import ts from "typescript";

const modules = new Map();
function load(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const mod = new Module(file); modules.set(file, mod);
  const require = createRequire(file);
  mod.require = id => id.startsWith(".") ? load(resolve(dirname(file), `${id}.ts`)) : require(id);
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
  return mod.exports;
}
const { designRequestBody, MAX_DESIGN_REQUEST_BYTES, MAX_COMPRESSED_DESIGN_BYTES } = load(resolve("lib/design-payload.ts"));
const { readDesignRequest } = load(resolve("lib/server/design-request.ts"));
const request = (body, headers = { "Content-Type": "application/json" }) => new Request("https://store.example/design", { method: "PUT", headers, body });

test("large grouped vectors round-trip through gzip with every path, transform and editor field intact", async () => {
  const objects = Array.from({ length: 7821 }, (_, index) => ({ type: "path", path: [["M", index / 17, -3.141592653589793], ["L", 44.001, index]], fill: index % 2 ? "#26b600" : "#e20000", stroke: null, scaleX: 0.123456789, visible: true }));
  const input = { baseRevision: 4, variantId: "size-36", designData: { right: { objects: [{ type: "group", objects, scaleX: 1.02 }] }, left: { objects: [{ type: "group", objects, angle: 182.5 }] } } };
  const packed = await designRequestBody(input);
  assert.equal(packed.headers["Content-Encoding"], "gzip");
  assert.ok(packed.body.size < Buffer.byteLength(JSON.stringify(input)) / 2);
  assert.deepEqual(await readDesignRequest(request(packed.body, packed.headers)), input);
});

test("small and older plain JSON clients retain the same document format", async () => {
  const input = { designData: { front: { objects: [] } }, variantId: "36", baseRevision: 1 };
  const packed = await designRequestBody(input);
  assert.equal(packed.headers["Content-Encoding"], undefined);
  assert.deepEqual(await readDesignRequest(request(packed.body, packed.headers)), input);
  const largePlain = { designData: { front: { objects: [{ type: "text", text: "x".repeat(600000) }] } } };
  assert.deepEqual(await readDesignRequest(request(JSON.stringify(largePlain))), largePlain);
});

test("bounded decoding rejects oversized plain/compressed input and gzip expansion", async () => {
  await assert.rejects(readDesignRequest(request("{}", { "Content-Type": "application/json", "Content-Length": String(MAX_DESIGN_REQUEST_BYTES + 1) })), error => error.status === 413);
  await assert.rejects(readDesignRequest(request(gzipSync("{}"), { "Content-Type": "application/json", "Content-Encoding": "gzip", "Content-Length": String(MAX_COMPRESSED_DESIGN_BYTES + 1) })), error => error.status === 413);
  const expanded = gzipSync(JSON.stringify({ text: "x".repeat(MAX_DESIGN_REQUEST_BYTES) }));
  await assert.rejects(readDesignRequest(request(expanded, { "Content-Type": "application/json", "Content-Encoding": "gzip" })), error => error.status === 413);
  await assert.rejects(designRequestBody({ text: "x".repeat(MAX_DESIGN_REQUEST_BYTES) }), /32 MB/);
});

test("malformed JSON, damaged gzip and unsupported encodings fail with actionable errors", async () => {
  for (const body of ["not json", "[]", "null"]) await assert.rejects(readDesignRequest(request(body)), error => error.status === 400);
  await assert.rejects(readDesignRequest(request("damaged", { "Content-Type": "application/json", "Content-Encoding": "gzip" })), error => error.status === 400);
  await assert.rejects(readDesignRequest(request("{}", { "Content-Type": "text/plain" })), error => error.status === 415);
  await assert.rejects(readDesignRequest(request("{}", { "Content-Type": "application/json", "Content-Encoding": "br" })), error => error.status === 415);
});
