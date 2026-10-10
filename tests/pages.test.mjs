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
  const pages = load(resolve("lib/server/pages.ts"));
  const menus = load(resolve("lib/server/menus.ts"));
  load(resolve("lib/server/menu-defaults.ts")).seedStoreMenus(db);
  const files = load(resolve("lib/server/content-files.ts"));
  return { db, pages, menus, files, state, load };
}
const draft = (changes = {}) => ({ title: "Our story", slug: "our-story", contentHtml: "<h2>Made personal</h2><p>Thoughtful everyday goods.</p>", visibility: "hidden", publishAt: null, seoTitle: "", seoDescription: "", ...changes });
const selected = (...pages) => pages.map(({id, revision}) => ({id, revision}));


test("pages persist rich text and Unicode handles with optimistic revisions", (t) => {
  const { pages } = fixture(t);
  const created = pages.savePage(draft({ title: "品牌故事", slug: "品牌故事" }), null);
  assert.equal(created.revision, 1); assert.equal(created.visibility, "hidden");
  assert.equal(pages.getPageBySlug("品牌故事").id, created.id);
  assert.match(created.contentText, /Made personal/);
  const edited = pages.savePage({...created, title: "New story"}, created.id);
  assert.equal(edited.revision, 2);
  assert.throws(() => pages.savePage({...created, title: "Stale"}, created.id), /changed in another window/);
  assert.equal(pages.getPage(created.id).title, "New story");
});
test("publication is enforced for hidden pages and on both sides of scheduled boundary", (t) => {
  const { pages, db } = fixture(t);
  const hidden = pages.savePage(draft(), null);
  assert.equal(pages.getPublicPage(hidden.slug), null);
  const scheduled = pages.savePage({...hidden, visibility: "visible", publishAt: 2000000000}, hidden.id);
  assert.equal(pages.getPublicPage(scheduled.slug, db, 1999999999), null);
  assert.equal(pages.getPublicPage(scheduled.slug, db, 2000000000).id, hidden.id);
  const published = pages.savePage({...scheduled, publishAt: null}, hidden.id);
  assert.equal(pages.getPublicPage(published.slug).id, hidden.id);
  assert.equal(pages.getPublicPage("missing"), null);
});
test("public page enumeration excludes hidden and not-yet-published sitemap entries", (t) => {
  const { pages, db } = fixture(t);
  pages.savePage(draft({ slug: "hidden" }), null);
  const visible = pages.savePage(draft({ slug: "visible", visibility: "visible" }), null);
  const scheduled = pages.savePage(draft({ slug: "scheduled", visibility: "visible", publishAt: 2000000000 }), null);
  assert.deepEqual(pages.listPublicPages(db, 1999999999).map(page => page.id), [visible.id]);
  assert.deepEqual(pages.listPublicPages(db, 2000000000).map(page => page.id), [scheduled.id, visible.id]);
});
test("HTML removes active content and remote images; library image existence is checked", (t) => {
  const { pages, db } = fixture(t);
  const imageId = "90000000-0000-4000-8000-000000000001";
  db.prepare("INSERT INTO catalog_images (id, mime_type, bytes, created_at) VALUES (?, 'image/png', ?, 1)").run(imageId, new Uint8Array([1]));
  const page = pages.savePage(draft({contentHtml: `<script>alert(1)</script><iframe src='https://evil.test'></iframe><p onclick='bad()'>Safe</p><a href='javascript:bad()'>link</a><img src='https://evil.test/i.png'><img src='/api/store/catalog-images/${imageId}' alt='story'>`}), null);
  assert.doesNotMatch(page.contentHtml, /script|iframe|onclick|javascript|evil\.test/);
  assert.match(page.contentHtml, /alt="story"/);
  assert.equal(db.prepare("SELECT retained FROM catalog_images WHERE id = ?").get(imageId).retained, 1);
  assert.throws(() => pages.savePage(draft({slug: "missing-image", contentHtml: '<img src="/api/store/catalog-images/90000000-0000-4000-8000-000000000099">'}), null), /no longer exists/);
});
test("invalid fields and duplicate handles never partially save", (t) => {
  const { pages } = fixture(t);
  const page = pages.savePage(draft(), null);
  for (const changes of [{title: " "}, {slug: "../attack"}, {slug: "UPPER"}, {visibility: "private"}, {publishAt: NaN}, {publishAt: -1}, {contentHtml: "x".repeat(50001)}, {seoTitle: "x".repeat(71)}, {seoDescription: "x".repeat(321)}]) assert.throws(() => pages.savePage(draft({...changes}), null));
  assert.throws(() => pages.savePage(draft(), null), /already in use/);
  assert.equal(pages.listPages(new URLSearchParams()).total, 1);
  assert.equal(pages.getPage(page.id).revision, 1);
});
test("bulk operations validate all revisions atomically and clear schedules", (t) => {
  const { pages } = fixture(t);
  const first = pages.savePage(draft({visibility: "visible", publishAt: 2000000000}), null);
  const second = pages.savePage(draft({title: "Guide", slug: "guide"}), null);
  assert.throws(() => pages.bulkPages({action: "visible", pages: [...selected(first), {id:second.id, revision:99}]}), /selected page changed/);
  assert.equal(pages.getPage(first.id).publishAt, 2000000000);
  assert.equal(pages.bulkPages({action: "visible", pages: selected(first, second)}), 2);
  const updated = [pages.getPage(first.id), pages.getPage(second.id)];
  assert.equal(updated[0].publishAt, null);
  assert.equal(pages.getPublicPage(second.slug).id, second.id);
  assert.throws(() => pages.bulkPages({action: "delete", pages: selected(...updated)}), /Confirm/);
  assert.throws(() => pages.bulkPages({action: "hidden", pages: selected(updated[0], updated[0])}), /different/);
  pages.bulkPages({action: "hidden", pages: selected(...updated)});
  assert.equal(pages.getPublicPage(first.slug), null);
  pages.bulkPages({action: "delete", pages: selected(pages.getPage(first.id), pages.getPage(second.id)), confirmDelete: true});
  assert.equal(pages.listPages(new URLSearchParams()).total, 0);
});
test("search escapes SQL wildcards, filters visibility and paginates", (t) => {
  const { pages } = fixture(t);
  for(let i = 0; i < 32; i++) pages.savePage(draft({slug:`page-${i}`, title: i === 0 ? "100% cotton" : `Page ${i}`, visibility: i === 1 || i === 2 ? "visible" : "hidden", publishAt: i === 2 ? 2000000000 : null}), null);
  assert.equal(pages.listPages(new URLSearchParams("q=%25")).total, 1);
  assert.equal(pages.listPages(new URLSearchParams("visibility=visible")).total, 1);
  assert.equal(pages.listPages(new URLSearchParams("visibility=scheduled")).total, 1);
  assert.equal(pages.listPages(new URLSearchParams("visibility=hidden")).total, 30);
  assert.equal(pages.listPages(new URLSearchParams("page=2")).pages.length, 2);
  assert.equal(pages.listPages(new URLSearchParams("page=999")).page, 2);
});
test("page menu destinations use stable IDs, follow handle edits, and disappear when hidden or deleted", (t) => {
  const { pages, menus } = fixture(t);
  let page = pages.savePage(draft({visibility:"visible"}), null);
  menus.saveMenu({title:"Page menu", handle:"page-menu", placement:"main", items:[{id:"story", label:"Our story", kind:"page", target:page.id, children:[]}]}, null);
  assert.equal(menus.storeNavigation().main[0].href, "/pages/our-story");
  page = pages.savePage({...page, slug:"new-story"}, page.id);
  assert.equal(menus.storeNavigation().main[0].href, "/pages/new-story");
  page = pages.savePage({...page, visibility:"hidden"}, page.id);
  assert.deepEqual(menus.storeNavigation().main, []);
  assert.equal(menus.menuResources().find(item => item.id === page.id).available, false);
  pages.bulkPages({action:"delete",pages:selected(page),confirmDelete:true});
  assert.deepEqual(menus.storeNavigation().main, []);
});
test("hidden page image and document references protect Files against deletion", (t) => {
  const { pages, files, db } = fixture(t);
  const imageId = "90000000-0000-4000-8000-000000000001";
  const fileId = "90000000-0000-4000-8000-000000000002";
  db.prepare("INSERT INTO catalog_images (id, mime_type, bytes, created_at) VALUES (?, 'image/png', ?, 1)").run(imageId, new Uint8Array([1]));
  db.prepare("INSERT INTO content_files (id, file_name, mime_type, kind, bytes, created_at, updated_at) VALUES (?, 'guide.txt', 'text/plain', 'file', ?, 1, 1)").run(fileId, new Uint8Array([1]));
  const page = pages.savePage(draft({contentHtml:`<img src='/api/store/catalog-images/${imageId}'><a href='/api/store/files/${fileId}'>Guide</a>`}), null);
  for(const id of [imageId, fileId]) {
    assert.equal(files.getFile(id).usedIn[0].kind, "page");
    assert.throws(() => files.deleteFiles([{id,revision:1}]), /in use/);
  }
  pages.bulkPages({action:"delete",pages:selected(page),confirmDelete:true});
  files.deleteFiles([{id:imageId,revision:1},{id:fileId,revision:1}]);
  assert.equal(files.listFiles(new URLSearchParams()).total, 0);
});
test("Pages API enforces sessions, roles, origin, JSON, and stale writes", async (t) => {
  const { state, load } = fixture(t);
  const collection = load(resolve("app/api/admin/pages/route.ts"));
  const detail = load(resolve("app/api/admin/pages/[id]/route.ts"));
  const request = (body, origin = "http://localhost:3020") => ({headers: new Headers({"Content-Type":"application/json", "x-printine-request":"1", Origin:origin}), nextUrl:{origin:"http://localhost:3020",searchParams:new URLSearchParams()},json:async()=>body});
  assert.equal(collection.GET(request()).status, 401);
  assert.equal((await collection.POST(request(draft()))).status, 401);
  state.actor={role:"staff"};
  assert.equal(collection.GET(request()).status, 200);
  assert.equal((await collection.POST(request(draft()))).status, 403);
  state.actor={role:"admin"};
  assert.equal((await collection.POST(request(draft(), "https://evil.example"))).status,403);
  assert.equal((await collection.POST(request([]))).status,400);
  const created = await collection.POST(request(draft())); assert.equal(created.status,201);
  const {page} = await created.json(); const context={params:Promise.resolve({id:page.id})};
  assert.equal((await detail.PATCH(request({...page,title:"Edited"}),context)).status,200);
  assert.equal((await detail.PATCH(request(page),context)).status,409);
  state.actor={role:"staff"};
  assert.equal((await detail.DELETE(request({revision:2,confirmDelete:true}),context)).status,403);
  assert.equal((await collection.PATCH(request({action:"visible",pages:[{id:page.id,revision:2}]}))).status,403);
  state.actor={role:"owner"};
  assert.equal((await detail.DELETE(request({revision:2,confirmDelete:false}),context)).status,400);
  assert.equal((await detail.DELETE(request({revision:2,confirmDelete:true}),context)).status,200);
});
