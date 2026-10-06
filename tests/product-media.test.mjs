import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { mergeProductMedia, parseMediaPreferences, sourceMedia } from "../lib/product-media.ts";

const source = { media: [{ id: "cover", type: "image", name: "Cover", url: "https://untrusted.test/private" },
  { id: "view:front", type: "image", name: "Front" }, { id: "video:one", type: "video", name: "Video" }] };
const product = { id: "product", sourceKind: "model", sourceId: "model", sourceVersion: 2, sourceAppId: "app", sourceEnvironment: "development", sourceImageHidden: false, mediaPreferences: { order: [], hidden: [] } };
function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  const state = { connection: { connected: true, appId: "app", environment: "development" }, requests: [], remote: { ...source, publishedVersion: 2 }, rangeStatus: 206 };
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = (id) => {
      if (!id.startsWith(".")) return require(id);
      const path = resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/printine.ts")) return {
        connectionStatus: () => ({ ...state.connection }),
        printineRequest: async (path, init, accepted) => {
          state.requests.push({ path, init, accepted });
          if (!path.includes("/media/")) return Response.json(state.remote);
          return new Response(state.rangeStatus === 416 ? null : new Uint8Array([1, 2]), { status: state.rangeStatus, headers: { "content-type": "video/mp4", "content-range": state.rangeStatus === 416 ? "bytes */10" : "bytes 0-1/10", "accept-ranges": "bytes" } });
        },
      };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  };
  return { db, state, media: load(resolve("lib/server/product-media.ts")), products: () => load(resolve("lib/server/products.ts")) };
}

test("source URLs are derived locally; invalid or duplicate media IDs are ignored", () => {
  const rows = sourceMedia({ media: [...source.media, { id: "cover", type: "image" }, { id: "../private", type: "image" }] }, "shop/id");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].url, "/api/store/product-media/shop%2Fid/cover");
  assert.equal(sourceMedia(source, "shop", true)[2].url, "/api/admin/product-media/shop/video%3Aone");
  assert.ok(rows.every((row) => !row.url.includes("untrusted")));
});
test("uploads coexist with every source angle and video; refresh preserves cover, order and hidden choices", () => {
  const upload = { id: "upload:own", type: "image", name: "Own cover", url: "/own" };
  const prefs = { order: ["upload:own", "source:view:front", "source:video:one"], hidden: ["source:cover"] };
  const next = sourceMedia({ media: [...source.media, { id: "view:back", type: "image" }] }, "shop");
  assert.deepEqual(mergeProductMedia([upload], next, prefs).map((row) => row.id), ["upload:own", "source:view:front", "source:video:one", "source:view:back"]);
  assert.deepEqual(mergeProductMedia([upload], next, prefs, true), [upload]);
  assert.throws(() => parseMediaPreferences({ order: ["https://evil.test"], hidden: [] }));
  assert.throws(() => parseMediaPreferences({ order: ["source:cover", "source:cover"], hidden: [] }));
});
test("media proxy is App/environment/version scoped and refuses hidden or unknown items before fetching bytes", async (t) => {
  const { media, state } = fixture(t); const request = new Request("https://shop/media");
  assert.equal((await media.productSourceMedia(product)).length, 3);
  state.connection.appId = "different"; assert.deepEqual(await media.productSourceMedia(product), []);
  state.connection.appId = "app"; state.connection.environment = "live"; assert.deepEqual(await media.productSourceMedia(product), []);
  state.connection.environment = "development"; state.remote.publishedVersion = 3; assert.deepEqual(await media.productSourceMedia(product), []);
  state.remote.publishedVersion = 2;
  assert.equal((await media.proxyProductMedia(request, product, "unknown")).status, 404);
  assert.equal((await media.proxyProductMedia(request, { ...product, mediaPreferences: { order: [], hidden: ["source:video:one"] } }, "video:one")).status, 404);
  assert.equal(state.requests.filter((row) => row.path.includes("/media/")).length, 0);
});
test("media proxy preserves video ranges and 416 headers and rejects multiple ranges", async (t) => {
  const { media, state } = fixture(t);
  const request = new Request("https://shop/media", { headers: { Range: "bytes=0-1" } });
  const response = await media.proxyProductMedia(request, product, "video:one");
  assert.equal(response.status, 206); assert.equal(response.headers.get("content-range"), "bytes 0-1/10");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const upstream = state.requests.at(-1); assert.equal(upstream.path, "/v1/models/model/media/video%3Aone?version=2");
  assert.equal(upstream.init.headers.Range, "bytes=0-1"); assert.deepEqual(upstream.accepted, [416]);
  state.rangeStatus = 416;
  assert.equal((await media.proxyProductMedia(request, product, "video:one")).headers.get("content-range"), "bytes */10");
  assert.equal((await media.proxyProductMedia(new Request("https://shop/media", { headers: { Range: "bytes=0-1,3-4" } }), product, "video:one")).status, 416);
});
test("merchant gallery preferences survive unrelated product saves and invalid input cannot change them", async (t) => {
  const { db, products } = fixture(t);
  db.exec("INSERT INTO store_products(id,source_kind,customization_mode,title,slug,created_at,updated_at) VALUES('manual','manual','standard','Hat','hat',1,1)");
  const prefs = { order: ["source:view:front"], hidden: ["source:cover"] };
  const api = products(); await api.saveProduct("manual", { mediaPreferences: prefs });
  await api.saveProduct("manual", { title: "New hat" });
  assert.deepEqual(api.getProduct("manual").mediaPreferences, prefs);
  await assert.rejects(api.saveProduct("manual", { mediaPreferences: { order: ["arbitrary"], hidden: [] } }));
  assert.deepEqual(api.getProduct("manual").mediaPreferences, prefs);
});
