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
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("INSERT INTO catalog_categories (id, name, slug, status, sort_order, created_at, updated_at) VALUES ('cat_apparel', 'Apparel', 'apparel', 'active', 0, 1, 1)");
  t.after(() => db.close());
  const cache = new Map();
  const state = { actor: null };
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file);
    cache.set(file, mod);
    const require = createRequire(file);
    mod.require = (id) => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/auth.ts")) return { adminFromRequest: () => state.actor };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  };
  const menus = load(resolve("lib/server/menus.ts"));
  const defaults = load(resolve("lib/server/menu-defaults.ts"));
  const validation = load(resolve("lib/menus.ts"));
  defaults.seedStoreMenus(db);
  return { db, menus, defaults, validation, state, load };
}
const item = (id, children = [], kind = "page", target = "home") => ({ id, label: id, kind, target, children });
const draft = (items = [item("home")], placement = null) => ({ title: "Campaign menu", handle: "campaign-menu", items, placement });

test("defaults seed once and do not restore merchant edits", (t) => {
  const { db, menus, defaults } = fixture(t);
  assert.equal(menus.listMenus().length, 3);
  const main = menus.listMenus().find((menu) => menu.placement === "main");
  assert.equal(main.items[1].target, "cat_apparel");
  menus.saveMenu({ ...main, items: [] }, main.id);
  defaults.seedStoreMenus(db);
  assert.deepEqual(menus.listMenus().find((menu) => menu.id === main.id).items, []);
});
test("creates and saves a reordered three-level tree; stale writes cannot replace it", (t) => {
  const { menus } = fixture(t);
  const created = menus.saveMenu(draft([item("one", [item("two", [item("three")])]), item("last")]), null);
  const saved = menus.saveMenu({ ...created, items: [created.items[1], created.items[0]] }, created.id);
  assert.equal(saved.revision, 2);
  assert.equal(saved.items[0].id, "last");
  assert.throws(() => menus.saveMenu({ ...created, title: "Stale" }, created.id), /changed in another window/);
  assert.deepEqual(menus.listMenus().find((menu) => menu.id === created.id), saved);
});
test("rejects fourth levels, duplicate IDs, oversized trees, and missing destinations", (t) => {
  const { menus } = fixture(t);
  for (const [items, pattern] of [
    [[item("a", [item("b", [item("c", [item("d")])])])], /three levels/],
    [[item("same"), item("same")], /unique/],
    [Array.from({ length: 101 }, (_, index) => item(`i${index}`)), /100 items/],
    [[item("missing", [], "product", "no-product")], /no longer exists/],
  ]) assert.throws(() => menus.saveMenu(draft(items), null), pattern);
  assert.equal(menus.listMenus().length, 3);
});
test("rejects unsafe URLs while supporting site, external, email, and grouping links", (t) => {
  const { validation } = fixture(t);
  for (const url of ["javascript:alert(1)", "data:text/html,test", "//evil.test", "/%2fattack.test", "/\\attack.test", "https://user:pass@example.com", "https://example.com/%0a", "https://example.com/\n"]) assert.equal(validation.safeMenuUrl(url), false, url);
  for (const url of ["/shop?category=apparel", "https://example.com/path", "http://localhost:3020/about", "mailto:hello@example.com", "#"]) assert.equal(validation.safeMenuUrl(url), true, url);
});
test("default handles and menus are protected, custom handles must be unique", (t) => {
  const { menus } = fixture(t);
  const main = menus.listMenus()[0];
  assert.throws(() => menus.saveMenu({ ...main, handle: "different" }, main.id), /cannot be changed/);
  assert.throws(() => menus.deleteMenu(main.id, { confirmTitle: main.title, revision: main.revision }), /cannot be deleted/);
  menus.saveMenu(draft(), null);
  assert.throws(() => menus.saveMenu(draft(), null), /already in use/);
});
test("placement replacement is atomic and invalidates the previous editor revision", (t) => {
  const { menus } = fixture(t);
  const main = menus.listMenus().find((menu) => menu.placement === "main");
  const campaign = menus.saveMenu(draft([item("campaign")], "main"), null);
  const replaced = menus.listMenus().find((menu) => menu.id === main.id);
  assert.equal(replaced.placement, null);
  assert.equal(replaced.revision, main.revision + 1);
  assert.equal(menus.storeNavigation().main[0].label, "campaign");
  assert.throws(() => menus.saveMenu({ ...main, title: "Overwrite" }, main.id), /changed in another window/);
  assert.throws(() => menus.deleteMenu(campaign.id, { confirmTitle: campaign.title, revision: campaign.revision }), /Not displayed/);
  const unassigned = menus.saveMenu({ ...campaign, placement: null }, campaign.id);
  menus.deleteMenu(unassigned.id, { confirmTitle: unassigned.title, revision: unassigned.revision });
  assert.equal(menus.listMenus().length, 3);
});
test("failed saves roll back any placement replacement", (t) => {
  const { db, menus } = fixture(t);
  const before = menus.listMenus();
  db.exec("CREATE TRIGGER fail_menu_insert BEFORE INSERT ON store_menus BEGIN SELECT RAISE(ABORT, 'Simulated failure'); END");
  assert.throws(() => menus.saveMenu(draft([], "main"), null), /Simulated failure/);
  assert.deepEqual(menus.listMenus(), before);
});
test("resource references follow changed slugs and hide unpublished/deleted destinations", (t) => {
  const { db, menus } = fixture(t);
  db.exec("INSERT INTO store_products (id, source_kind, customization_mode, title, slug, status, created_at, updated_at) VALUES ('p', 'manual', 'standard', 'Product', 'old-slug', 'published', 1, 1)");
  menus.saveMenu(draft([item("Product", [], "product", "p"), item("Category", [], "category", "cat_apparel")], "main"), null);
  assert.equal(menus.storeNavigation().main[0].href, "/products/printine/old-slug");
  db.exec("UPDATE store_products SET slug = 'new-slug' WHERE id = 'p'; UPDATE catalog_categories SET slug = 'clothing' WHERE id = 'cat_apparel'");
  assert.equal(menus.storeNavigation().main[0].href, "/products/printine/new-slug");
  assert.equal(menus.storeNavigation().main[1].href, "/shop?category=clothing");
  db.exec("UPDATE store_products SET status = 'draft' WHERE id = 'p'; DELETE FROM catalog_categories WHERE id = 'cat_apparel'");
  assert.deepEqual(menus.storeNavigation().main, []);
});
test("invalid placement values are rejected before any database changes", (t) => {
  const { menus } = fixture(t);
  for (const placement of [undefined, "constructor", "__proto__", "other"]) assert.throws(() => menus.saveMenu({ ...draft([]), placement }, null), /where to display/);
  assert.equal(menus.listMenus().length, 3);
});

test("menu APIs enforce sessions, owner/admin mutation rights, origin, and stale revisions", async (t) => {
  const { state, load } = fixture(t);
  const collection = load(resolve("app/api/admin/menus/route.ts"));
  const detail = load(resolve("app/api/admin/menus/[id]/route.ts"));
  const request = (body, origin = "http://localhost:3020") => ({
    headers: new Headers({ "Content-Type": "application/json", "x-printine-request": "1", Origin: origin }),
    nextUrl: { origin: "http://localhost:3020" }, json: async () => body,
  });
  assert.equal(collection.GET(request()).status, 401);
  assert.equal((await collection.POST(request(draft()))).status, 401);
  state.actor = { role: "staff" };
  assert.equal(collection.GET(request()).status, 200);
  assert.equal((await collection.POST(request(draft()))).status, 403);
  state.actor = { role: "admin" };
  assert.equal((await collection.POST(request(draft(), "https://other.example"))).status, 403);
  const created = await collection.POST(request(draft()));
  assert.equal(created.status, 201);
  const { menu } = await created.json();
  const context = { params: Promise.resolve({ id: menu.id }) };
  assert.equal((await detail.PATCH(request({ ...menu, title: "Edited" }), context)).status, 200);
  assert.equal((await detail.PATCH(request({ ...menu, title: "Stale" }), context)).status, 409);
  state.actor = { role: "staff" };
  assert.equal((await detail.DELETE(request({ confirmTitle: "Edited", revision: 2 }), context)).status, 403);
});
