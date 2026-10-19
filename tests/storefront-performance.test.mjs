import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { displayAvailability } from "../lib/server/display-availability-cache.ts";
import { createModelVersionFixture } from "./helpers/model-version-fixture.mjs";

test("catalog availability coalesces concurrent reads and expires 15 seconds after completion", async () => {
  const db = {}, now = { value: 0 }; let calls = 0, finish;
  const check = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const first = displayAvailability(db, "binding", check, () => now.value);
  const second = displayAvailability(db, "binding", check, () => now.value);
  await Promise.resolve(); assert.equal(calls, 1);
  now.value = 2_000; finish(true);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  now.value = 16_999;
  assert.equal(await displayAvailability(db, "binding", async () => { throw Error("unexpected read"); }, () => now.value), true);
  now.value = 17_000;
  assert.equal(await displayAvailability(db, "binding", async () => false, () => now.value), false);
});

test("database, credentials and product bindings cannot share availability; failures are never retained", async () => {
  const db = {}, other = {}; let calls = 0;
  const yes = async () => { calls++; return true; };
  await displayAvailability(db, "app-a:version-1", yes);
  await displayAvailability(other, "app-a:version-1", yes);
  await displayAvailability(db, "app-b:version-1", yes);
  assert.equal(calls, 3);
  assert.equal(await displayAvailability(db, "unavailable", async () => false), false);
  assert.equal(await displayAvailability(db, "unavailable", yes), true);
  await assert.rejects(displayAvailability(db, "failure", async () => { throw Error("upstream"); }), /upstream/);
  assert.equal(await displayAvailability(db, "failure", yes), true);
});

test("the display cache stays bounded", async () => {
  const db = {};
  for (let index = 0; index < 129; index++) await displayAvailability(db, String(index), async () => true);
  assert.equal(await displayAvailability(db, "0", async () => false), false);
});

test("only display lists reuse checks; fresh detail reads still reject withdrawn sources", async t => {
  const f = createModelVersionFixture(t);
  assert.equal((await f.products.availablePublishedProducts({ displayCache: true })).length, 1);
  const reads = f.state.requests.length;
  f.db.exec("UPDATE store_products SET title='New merchant title'; UPDATE store_product_variants SET price_cents=2500");
  const cards = await f.products.availablePublishedProducts({ displayCache: true });
  assert.equal(f.state.requests.length, reads);
  assert.equal(cards[0].title, "New merchant title");
  assert.equal(cards[0].variants[0].priceCents, 2500);
  f.state.available = false;
  assert.equal(await f.products.availablePublishedProduct("custom-slug"), null);
  assert.deepEqual(await f.products.availablePublishedProducts(), []);
  f.state.connection.appId = "another-app";
  assert.deepEqual(await f.products.availablePublishedProducts({ displayCache: true }), []);
});

test("binding edits and unpublishing bypass the display cache immediately", async t => {
  const f = createModelVersionFixture(t);
  await f.products.availablePublishedProducts({ displayCache: true });
  f.state.available = false;
  f.db.exec("UPDATE store_products SET source_version=3");
  assert.deepEqual(await f.products.availablePublishedProducts({ displayCache: true }), []);
  f.db.exec("UPDATE store_products SET status='draft'");
  assert.deepEqual(await f.products.availablePublishedProducts({ displayCache: true }), []);
});

test("a cover reuses its source metadata and retains live withdrawal checks on the next request", async t => {
  const f = createModelVersionFixture(t);
  const route = f.load(resolve("app/api/store/printine-images/[id]/route.ts"));
  const request = () => new Request("https://shop.test/api/store/printine-images/product");
  const params = { params: Promise.resolve({ id: "product" }) };
  const response = await route.GET(request(), params);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(f.state.requests.filter(path => path === "/v1/models/model").length, 1);
  assert.equal((await route.GET(new Request(request().url + "?version=999"), params)).status, 404);
  f.state.available = false;
  assert.equal((await route.GET(request(), params)).status, 404);
});
