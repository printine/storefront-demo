import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("db/schema.sql", "utf8"));
  t.after(() => db.close());
  const cache = new Map(); const state = { actor: null };
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = (id) => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/auth.ts")) return { adminFromRequest: () => state.actor };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  return { db, state, load, files: load(resolve("lib/server/content-files.ts")) };
}
const png = () => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])], "image.png", { type: "image/png" });
const textFile = (name = "guide.txt") => new File(["A store download."], name, { type: "text/plain" });
const selected = (file) => ({ id: file.id, revision: file.revision });
const addProduct = (db, imageId = null, html = null) => db.prepare("INSERT INTO store_products (id, source_kind, customization_mode, title, slug, status, image_id, description_html, created_at, updated_at) VALUES ('product', 'manual', 'standard', 'A product', 'a-product', 'draft', ?, ?, 1, 1)").run(imageId, html);

test("uploads share a persistent image library with product pickers and public downloads", async (t) => {
  const { db, files, load } = fixture(t);
  const image = await files.uploadFile(png()); const document = await files.uploadFile(textFile());
  assert.equal(image.kind, "image"); assert.equal(document.kind, "file");
  db.prepare("UPDATE catalog_images SET created_at = 1 WHERE id = ?").run(image.id);
  load(resolve("lib/server/catalog-image.ts")).pruneAbandonedImages(db);
  assert.equal(files.getFile(image.id).id, image.id);
  assert.equal(files.listFiles(new URLSearchParams()).total, 2);
  assert.equal(files.listFiles(new URLSearchParams({ kind: "file" })).files[0].id, document.id);
  const response = await load(resolve("app/api/store/files/[id]/route.ts")).GET(new Request(`http://localhost${document.url}`), { params: Promise.resolve({ id: document.id }) });
  assert.equal(await response.text(), "A store download.");
  assert.match(response.headers.get("content-disposition"), /attachment/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});
test("sniffs file contents, rejects unsupported formats, and enforces separate size limits", async (t) => {
  const { files } = fixture(t);
  for (const file of [new File(["not a png"], "bad.png", { type: "image/png" }), new File(["<svg/>"], "bad.svg"), new File(["<html/>"], "bad.html"), new File([new Uint8Array([255, 254])], "bad.txt"), new File(["a\0b"], "bad.csv"), new File([], "empty.txt")]) await assert.rejects(files.uploadFile(file));
  await assert.rejects(files.uploadFile(new File([new Uint8Array(20 * 1024 * 1024 + 1)], "large.txt")), /20 MB/);
  const bytes = new Uint8Array(3 * 1024 * 1024 + 1); bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  await assert.rejects(files.uploadFile(new File([bytes], "large.png")), /3 MB/);
  assert.equal(files.listFiles(new URLSearchParams()).total, 0);
});
test("renaming and alt text keep URLs stable and prevent stale writes and extension changes", async (t) => {
  const { files } = fixture(t); const image = await files.uploadFile(png());
  const saved = files.updateFile(image.id, { name: "cap.png", altText: "A patterned cap", revision: image.revision });
  assert.equal(saved.url, image.url); assert.equal(saved.revision, 2); assert.equal(saved.altText, "A patterned cap");
  assert.equal(files.listFiles(new URLSearchParams({ q: "patterned" })).files[0].id, image.id);
  assert.throws(() => files.updateFile(image.id, { name: "old.png", altText: "", revision: 1 }), /another window/);
  for (const name of ["../../cap.png", "cap.pdf", "bad\n.png"]) assert.throws(() => files.updateFile(image.id, { name, altText: "", revision: 2 }));
  assert.throws(() => files.updateFile(image.id, { name: "cap.png", altText: "a".repeat(513), revision: 2 }), /512/);
});
test("search treats SQL wildcard characters literally and pagination clamps after deletion", async (t) => {
  const { files } = fixture(t); await files.uploadFile(textFile("sale_20%.txt")); await files.uploadFile(textFile("sale.txt"));
  assert.equal(files.listFiles(new URLSearchParams({ q: "_20%" })).total, 1);
  assert.equal(files.listFiles(new URLSearchParams({ page: "9999" })).page, 1);
  assert.equal(files.listFiles(new URLSearchParams({ kind: "image" })).total, 0);
});
test("batch deletion is atomic and protects product gallery and description references", async (t) => {
  const { db, files } = fixture(t); const image = await files.uploadFile(png()); const unused = await files.uploadFile(textFile());
  addProduct(db, null, `<p><img src="${image.url}"></p>`);
  assert.equal(files.getFile(image.id).usedIn[0].kind, "product");
  assert.throws(() => files.deleteFiles([selected(unused), selected(image)]), /in use/);
  assert.equal(files.getFile(unused.id).id, unused.id);
  db.exec("UPDATE store_products SET description_html = NULL");
  db.prepare("INSERT INTO store_product_images (product_id, image_id, sort_order) VALUES ('product', ?, 0)").run(image.id);
  assert.throws(() => files.deleteFiles([selected(image)]), /in use/);
  db.exec("DELETE FROM store_product_images");
  files.deleteFiles([selected(image), selected(unused)]);
  assert.equal(files.listFiles(new URLSearchParams()).total, 0);
});
test("product gallery metadata reads the saved library alt text", async (t) => {
  const { db, files, load } = fixture(t); const image = await files.uploadFile(png());
  addProduct(db, image.id);
  db.prepare("INSERT INTO store_product_images (product_id, image_id, sort_order) VALUES ('product', ?, 0)").run(image.id);
  files.updateFile(image.id, { name: image.name, altText: "A lilac cap", revision: image.revision });
  const product = load(resolve("lib/server/products.ts")).getProduct("product");
  assert.deepEqual(product.imageUrls, [image.url]);
  assert.deepEqual(product.imageAltTexts, ["A lilac cap"]);
});
test("protects category covers, nested menu downloads, and historical order snapshots", async (t) => {
  const { db, files } = fixture(t); const image = await files.uploadFile(png()); const doc = await files.uploadFile(textFile());
  db.prepare("INSERT INTO catalog_categories (id, name, slug, image_id, created_at, updated_at) VALUES ('cat', 'Category', 'category', ?, 1, 1)").run(image.id);
  db.prepare("INSERT INTO store_menus (id, title, handle, items_json, updated_at) VALUES ('menu', 'A menu', 'menu', ?, 1)").run(JSON.stringify([{ children: [{ target: `http://localhost:3020${doc.url}` }] }]));
  assert.equal(files.getFile(image.id).usedIn[0].kind, "category");
  assert.equal(files.getFile(doc.id).usedIn[0].kind, "menu");
  assert.throws(() => files.deleteFiles([selected(doc)]), /in use/);
  db.exec("DELETE FROM store_menus");
  // Exercise immutable order snapshots without requiring an unrelated checkout fixture.
  db.exec("DROP TABLE demo_orders; CREATE TABLE demo_orders (id TEXT, order_no TEXT, items_json TEXT)");
  db.prepare("INSERT INTO demo_orders VALUES ('order', '1001', ?)").run(JSON.stringify([{ imageUrl: image.url }]));
  db.exec("DELETE FROM catalog_categories");
  assert.equal(files.getFile(image.id).usedIn[0].kind, "order");
  assert.throws(() => files.deleteFiles([selected(image)]), /in use/);
});
test("batch deletion rejects stale revisions and duplicate targets without deleting anything", async (t) => {
  const { files } = fixture(t); const doc = await files.uploadFile(textFile());
  files.updateFile(doc.id, { name: "new.txt", altText: "", revision: doc.revision });
  assert.throws(() => files.deleteFiles([selected(doc)]), /changed/);
  assert.throws(() => files.deleteFiles([{ id: doc.id, revision: 2 }, { id: doc.id, revision: 2 }]), /different/);
  assert.equal(files.listFiles(new URLSearchParams()).total, 1);
});
test("public videos support seeking and reject malformed or unsatisfiable ranges", async (t) => {
  const { files, load } = fixture(t);
  const video = await files.uploadFile(new File([new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 109, 112, 52, 50, 0, 0, 0, 0])], "video.mp4"));
  const route = load(resolve("app/api/store/files/[id]/route.ts")); const context = { params: Promise.resolve({ id: video.id }) };
  const response = await route.GET(new Request(`http://localhost${video.url}`, { headers: { Range: "bytes=4-7" } }), context);
  assert.equal(response.status, 206); assert.equal(await response.text(), "ftyp"); assert.equal(response.headers.get("content-range"), "bytes 4-7/16");
  for (const range of ["bytes=999-", "bytes=7-4", "bytes=-0", "bytes=0-1,4-5", "bytes=-"]) assert.equal((await route.GET(new Request(`http://localhost${video.url}`, { headers: { Range: range } }), context)).status, 416);
  assert.equal((await route.GET(new Request(`http://localhost${video.url}`, { headers: { Range: "bytes=-4" } }), context)).headers.get("content-length"), "4");
});
test("Files APIs enforce admin sessions, write roles, origin, and upload limits", async (t) => {
  const { state, load, files } = fixture(t); const doc = await files.uploadFile(textFile());
  const route = load(resolve("app/api/admin/files/route.ts")); const detail = load(resolve("app/api/admin/files/[id]/route.ts"));
  const request = (body = {}, origin = "http://localhost:3020") => ({ headers: new Headers({ "content-type": "application/json", "x-printine-request": "1", origin }), nextUrl: new URL("http://localhost:3020/api/admin/files"), json: async () => body });
  const context = { params: Promise.resolve({ id: doc.id }) };
  assert.equal(route.GET(request()).status, 401); assert.equal((await route.DELETE(request({ files: [selected(doc)] }))).status, 401);
  state.actor = { role: "staff" };
  assert.equal(route.GET(request()).status, 200); assert.equal((await route.POST(request())).status, 403); assert.equal((await detail.PATCH(request(), context)).status, 403);
  state.actor = { role: "admin" };
  assert.equal((await route.DELETE(request({ files: [selected(doc)] }, "https://foreign.test"))).status, 403);
  const oversized = request(); oversized.headers.set("content-type", "multipart/form-data"); oversized.headers.set("content-length", String(22 * 1024 * 1024));
  assert.equal((await route.POST(oversized)).status, 413);
  assert.equal((await detail.PATCH(request({ name: "saved.txt", altText: "", revision: 1 }), context)).status, 200);
  assert.equal((await detail.PATCH(request({ name: "stale.txt", altText: "", revision: 1 }), context)).status, 409);
  assert.equal((await route.DELETE(request({ files: [{ id: doc.id, revision: 2 }] }))).status, 200);
});
