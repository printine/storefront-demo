import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import ts from "typescript";

function fixture() {
  const connection = { connected: true, appId: "app", workspaceId: "workspace", environment: "live", verifiedAt: 1, keySuffix: "same", apiBaseUrl: "https://api.printine.dev" };
  const database = () => ({ credential: "encrypted-one", prepare: () => ({ get: () => ({ encrypted_key: state.db.credential }) }) });
  const state = { connection, requests: [], reply: () => Response.json({ revision: 1 }) };
  state.db = database();
  const file = resolve("lib/server/product-source-reads.ts"), mod = new Module(file), require = createRequire(file);
  mod.require = id => {
    if (id === "./db") return { getDb: () => state.db };
    if (id === "./printine") return {
      connectionStatus: () => ({ ...state.connection }),
      printineRequest: async path => { state.requests.push(path); return state.reply(path); },
    };
    return require(id);
  };
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
  const reads = mod.exports;
  return { state, database, reads, read: (path = "/v1/design-products/work") => reads.withProductSourceReads(() => reads.productSourceJson(path)) };
}

function gate() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("overlapping media routes share live metadata, then the next request observes a withdrawal", async () => {
  const f = fixture(), wait = gate();
  f.state.reply = async () => { await wait.promise; return Response.json({ revision: 1 }); };
  const requests = Array.from({ length: 4 }, () => f.read());
  assert.equal(f.state.requests.length, 1);
  wait.resolve();
  assert.deepEqual(await Promise.all(requests), Array.from({ length: 4 }, () => ({ revision: 1 })));
  f.state.reply = () => { throw new Error("Publication withdrawn"); };
  await assert.rejects(f.read(), /Publication withdrawn/);
  assert.equal(f.state.requests.length, 2);
  f.state.reply = () => Response.json({ revision: 2 });
  assert.deepEqual(await f.read(), { revision: 2 });
  assert.equal(f.state.requests.length, 3, "a failed shared request is not retained");
});

test("per-route duplicate reads still reuse settled metadata within that route only", async () => {
  const f = fixture();
  await f.reads.withProductSourceReads(async () => {
    assert.deepEqual(await f.reads.productSourceJson("/v1/models/model"), { revision: 1 });
    assert.deepEqual(await f.reads.productSourceJson("/v1/models/model"), { revision: 1 });
  });
  assert.equal(f.state.requests.length, 1);
  await f.read("/v1/models/model");
  assert.equal(f.state.requests.length, 2);
});

test("pending reads stay isolated by store, Gateway, App, environment and the complete credential", async () => {
  const f = fixture(), wait = gate();
  f.state.reply = async () => { await wait.promise; return Response.json({ revision: 1 }); };
  const requests = [f.read()];
  const originalDb = f.state.db;
  f.state.db = f.database(); requests.push(f.read());
  f.state.db = originalDb;
  for (const [field, value] of [["apiBaseUrl", "https://different.printine.dev"], ["appId", "different"], ["environment", "sandbox"], ["workspaceId", "different"], ["verifiedAt", 2]]) {
    const original = f.state.connection[field];
    f.state.connection[field] = value; requests.push(f.read());
    f.state.connection[field] = original;
  }
  f.state.db.credential = "encrypted-two-with-same-key-suffix-and-verification-time";
  requests.push(f.read());
  assert.equal(f.state.requests.length, requests.length);
  wait.resolve(); await Promise.all(requests);
});

test("sharing is bounded and leaves saturated reads fresh instead of evicting active requests", async () => {
  const f = fixture(), wait = gate();
  f.state.reply = async () => { await wait.promise; return Response.json({ revision: 1 }); };
  const requests = Array.from({ length: 130 }, (_, index) => f.read(`/v1/models/${index}`));
  requests.push(f.read("/v1/models/0"));
  assert.equal(f.state.requests.length, 130, "an admitted pending read still shares at capacity");
  requests.push(f.read("/v1/models/129"));
  assert.equal(f.state.requests.length, 131, "overflow is not retained");
  wait.resolve(); await Promise.all(requests);
});
