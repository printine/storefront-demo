import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

function loadArtworkModule(db) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file);
    cache.set(file, mod);
    const require = createRequire(file);
    mod.require = (id) => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, file);
    return mod.exports;
  }
  return load(resolve("lib/server/order-artworks.ts"));
}

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("db/schema.sql", "utf8"));
  db.prepare(`INSERT INTO demo_orders
    (id, order_no, access_token_hash, idempotency_key, email, address_json, items_json,
     subtotal_cents, shipping_cents, total_cents, shipping_method, created_at)
    VALUES ('order', 'PTEST', 'hash', 'idem', 'buyer@example.com', '{}', '[]', 0, 0, 0, 'Test', 1)`).run();
  t.after(() => db.close());
  return { db, artworks: loadArtworkModule(db) };
}

function insertImage(db, id, bytes) {
  db.prepare(`INSERT INTO customization_images
    (id, owner_kind, owner_id, mime_type, file_name, bytes, created_at)
    VALUES (?, 'guest', 'owner', 'image/png', 'artwork.png', ?, 1)`).run(id, bytes);
}

function snapshot(id) {
  return {
    print_areas: [{ id: "front", name: "Front" }],
    design_data: { front: { objects: [{ type: "image", src: `/api/store/customization-images/${id}` }] } },
  };
}

test("checkout accepts an original artwork between 5 MiB and 10 MiB", (t) => {
  const { db, artworks } = fixture(t);
  const id = "11111111-1111-4111-8111-111111111111";
  insertImage(db, id, new Uint8Array(5 * 1024 * 1024 + 1));
  const manifest = artworks.freezeOrderArtworks(db, "order", 0, snapshot(id), { kind: "guest", id: "owner" });
  assert.equal(manifest.artworks[0].byte_length, 5 * 1024 * 1024 + 1);
});

test("checkout rejects an original artwork larger than 10 MiB", (t) => {
  const { db, artworks } = fixture(t);
  const id = "22222222-2222-4222-8222-222222222222";
  insertImage(db, id, new Uint8Array(10 * 1024 * 1024 + 1));
  assert.throws(
    () => artworks.freezeOrderArtworks(db, "order", 0, snapshot(id), { kind: "guest", id: "owner" }),
    /10 MB/,
  );
});
