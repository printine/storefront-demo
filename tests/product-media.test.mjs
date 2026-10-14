import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { mergeProductMedia, parseMediaPreferences, sourceMedia, sourceMediaForProduct } from "../lib/product-media.ts";

const image = (id, fields = {}) => ({ id, type: "image", role: "view", name: id, mime: "image/webp", version: 2, ...fields });
const source = { id: "model", publishedVersion: 2, name: "Gallery", variants: [{ id: "remote-variant", name: "One size", optionValues: { Size: "One size" } }],
  media: [image("cover", { role: "cover", name: "Cover", url: "https://untrusted.test/private" }),
  image("view:front", { viewId: "front", name: "Front" }), { id: "video:one", type: "video", role: "video", mime: "video/mp4", version: 2, name: "Video" }] };
const product = { id: "product", sourceKind: "model", sourceId: "model", sourceVersion: 2, sourceAppId: "app", sourceEnvironment: "development", sourceImageHidden: false, mediaPreferences: { order: [], hidden: [] } };
function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  const state = { connection: { connected: true, appId: "app", environment: "development" }, requests: [], remote: structuredClone(source), rangeStatus: 206, mime: null };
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
        PrintineApiError: class extends Error { constructor(message, status) { super(message); this.status = status; } },
        printineRequest: async (path, init, accepted) => {
          state.requests.push({ path, init, accepted });
          if (!path.includes("/media/") && !path.endsWith("/cover") && !path.endsWith("/preview")) return Response.json(state.remote);
          const item = state.remote.media?.find(item => item.id === decodeURIComponent(path.split("/").at(-1).split("?")[0]));
          const status = init?.headers?.Range ? state.rangeStatus : 200;
          return new Response(status === 416 ? null : new Uint8Array([1, 2]), { status, headers: { "content-type": state.mime ?? item?.mime ?? "image/webp", ...(init?.headers?.Range ? { "content-range": status === 416 ? "bytes */10" : "bytes 0-1/10", "accept-ranges": "bytes" } : {}) } });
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
  const rows = sourceMedia({ media: [...source.media, image("cover"), image("../private")] }, "shop/id");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].url, "/api/store/product-media/shop%2Fid/cover");
  assert.equal(sourceMedia(source, "shop", true)[2].url, "/api/admin/product-media/shop/video%3Aone");
  assert.ok(rows.every((row) => !row.url.includes("untrusted")));
});
test("uploads coexist with every source angle and video; refresh preserves cover, order and hidden choices", () => {
  const upload = { id: "upload:own", type: "image", name: "Own cover", url: "/own" };
  const prefs = { order: ["upload:own", "source:view:front", "source:video:one"], hidden: ["source:cover"] };
  const next = sourceMedia({ media: [...source.media, image("view:back")] }, "shop");
  assert.deepEqual(mergeProductMedia([upload], next, prefs).map((row) => row.id), ["upload:own", "source:view:front", "source:video:one", "source:view:back"]);
  assert.deepEqual(mergeProductMedia([upload], next, prefs, true), [upload]);
  assert.throws(() => parseMediaPreferences({ order: ["https://evil.test"], hidden: [] }));
  assert.throws(() => parseMediaPreferences({ order: ["source:cover", "source:cover"], hidden: [] }));
});
test("media proxy is App/environment/version scoped and refuses hidden or unknown items before fetching bytes", async (t) => {
  const { media, state } = fixture(t); const request = new Request("https://shop/media");
  assert.equal((await media.productSourceMedia(product)).length, 3);
  state.connection.appId = "different"; await assert.rejects(media.productSourceMedia(product), error => error.status === 409);
  state.connection.appId = "app"; state.connection.environment = "live"; await assert.rejects(media.productSourceMedia(product), error => error.status === 409);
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

test("full media metadata retains immutable versions and optional view IDs and rejects non-product assets", () => {
  const rows = sourceMediaForProduct({ ...source, media: [...source.media,
    image("mask", { role: "mask" }), image("psd", { mime: "image/vnd.adobe.photoshop" }),
    image("old", { version: 1 }), image("wrong-type", { type: "video" })] }, product);
  assert.deepEqual(rows.map(row => row.id), ["source:cover", "source:view:front", "source:video:one"]);
  assert.equal(rows[1].viewId, "front"); assert.equal(rows[1].version, 2);
  assert.equal(rows[2].mime, "video/mp4");
  assert.deepEqual(sourceMediaForProduct({ ...source, id: "another-model" }, product), []);
});

test("missing and empty Model galleries retain one cover while malformed galleries do not", () => {
  for (const media of [undefined, []]) {
    const items = sourceMediaForProduct({ ...source, media }, product, true);
    assert.equal(items.length, 1); assert.equal(items[0].id, "source:cover");
    assert.equal(items[0].url, "/api/admin/product-media/product/cover");
    assert.equal(items[0].version, undefined);
  }
  assert.equal(sourceMediaForProduct({ ...source, publishedVersion: 3, media: [] }, product)[0].id, "source:cover");
  assert.deepEqual(sourceMediaForProduct({ ...source, media: [image("bad", { mime: "application/octet-stream" })] }, product), []);
});

test("storefront galleries follow the latest Model publication without changing the pinned template", () => {
  const latest = { ...source, publishedVersion: 3, media: source.media.map(item => ({ ...item, version: 3 })) };
  const gallery = sourceMediaForProduct(latest, product);
  assert.equal(gallery.length, 3);
  assert.ok(gallery.every(item => item.version === 3 && item.url.endsWith("?version=3")));
  assert.equal(product.sourceVersion, 2);
  assert.deepEqual(sourceMediaForProduct({ ...latest, publishedVersion: 1 }, product), []);
  assert.deepEqual(sourceMediaForProduct({ ...latest, id: "other" }, product), []);
  assert.deepEqual(sourceMediaForProduct({ ...latest, id: "work", revision: 3 }, { ...product, sourceId: "work", sourceKind: "design_product" }), []);
});

test("Designer galleries contain only approved WebP angles, with no Model blanks or videos added", async (t) => {
  const { state, media } = fixture(t);
  const work = { ...product, sourceKind: "design_product", sourceId: "work" };
  state.remote = { id: "work", revision: 2, media: [image("view:front", { role: "cover", viewId: "front" }), image("view:back", { viewId: "back" }),
    image("blank", { role: "gallery" }), image("jpeg", { mime: "image/jpeg" }), source.media[2]] };
  assert.deepEqual((await media.productSourceMedia(work)).map(item => item.id), ["source:view:front", "source:view:back"]);
  const bytes = await media.proxyProductMedia(new Request("https://shop/media"), work, "view:back");
  assert.equal(bytes.status, 200); assert.equal(state.requests.at(-1).path, "/v1/design-products/work/media/view%3Aback?version=2");
  state.remote.revision = 3; await assert.rejects(media.productSourceMedia(work), error => error.status === 409);
});

test("legacy byte proxy, cover ordering, hidden-source handling and MIME checks share known-ID protection", async (t) => {
  const { state, media } = fixture(t); const request = new Request("https://shop/media");
  state.remote.media = [];
  assert.equal((await media.proxyProductMedia(request, product, "cover")).status, 200);
  assert.equal(state.requests.at(-1).path, "/v1/models/model/cover");
  state.remote = structuredClone(source);
  const prefs = { order: ["source:video:one", "source:view:front", "source:cover"], hidden: [] };
  assert.equal(mergeProductMedia([], sourceMedia(source, "shop"), prefs)[0].id, "source:view:front");
  assert.equal((await media.proxyProductCover(request, { ...product, mediaPreferences: prefs })).status, 200);
  assert.equal(state.requests.at(-1).path, "/v1/models/model/media/view%3Afront?version=2");
  assert.equal((await media.proxyProductCover(request, { ...product, sourceImageHidden: true })).status, 404);
  state.mime = "text/html";
  const rejected = await media.proxyProductMedia(request, product, "view:front");
  assert.equal(rejected.status, 502); assert.equal(rejected.headers.get("cache-control"), "private, no-store");
  assert.equal((await media.proxyProductMedia(new Request("https://shop/media", { headers: { Range: "bytes=-" } }), product, "video:one")).status, 416);
});

test("import and explicit source resync retain uploads and preferences and append new source images", async (t) => {
  const { state, media, products, db } = fixture(t); const api = products();
  const imported = await api.createProduct({ sourceKind: "model", sourceId: "model" });
  assert.equal((await media.productSourceMedia(imported)).length, 3);
  const uploadId = "11111111-1111-4111-8111-111111111111";
  db.prepare("INSERT INTO catalog_images(id,mime_type,bytes,created_at) VALUES(?,'image/png',?,1)").run(uploadId, new Uint8Array([1]));
  const prefs = { order: [`upload:${uploadId}`, "source:view:front", "source:video:one"], hidden: ["source:cover"] };
  await api.saveProduct(imported.id, { imageIds: [uploadId], mediaPreferences: prefs });
  state.remote = { ...source, publishedVersion: 3, media: [...source.media, image("view:back", { viewId: "back" })].map(item => ({ ...item, version: 3 })) };
  assert.equal((await media.productSourceMedia(api.getProduct(imported.id))).length, 4);
  assert.equal(api.getProduct(imported.id).sourceVersion, 2);
  const synced = await api.replaceModel(imported.id, "model");
  assert.deepEqual(synced.imageIds, [uploadId]); assert.deepEqual(synced.mediaPreferences, prefs);
  const gallery = mergeProductMedia([{ id: `upload:${uploadId}`, type: "image", name: "Own image", url: "/own" }], await media.productSourceMedia(synced), synced.mediaPreferences);
  assert.deepEqual(gallery.map(item => item.id), [`upload:${uploadId}`, "source:view:front", "source:video:one", "source:view:back"]);
  assert.equal(synced.status, "draft"); assert.equal(synced.variants[0].priceCents, null);
});
