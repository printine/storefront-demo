import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { changePayloadForPrintine, recipientFullName, recipientWithNames } from "../lib/printine-recipient.ts";

const original = { firstName: "Mary Jane", lastName: "van der Berg" };
const recipient = { name: "Mary Jane van der Berg", country_code: "GB", address1: "12 Example St", address2: "", city: "London", province: "", postal_code: "SW1A 1AA", phone: "", email: "fixture@example.test" };
const change = () => ({ request_key: "recipient-fixture-key", type: "change_recipient", expected_order_version: 1, reason: "Correct recipient", recipient: { ...recipient, first_name: "Mary", last_name: "Jane van der Berg" } });

function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); db.exec("PRAGMA foreign_keys=ON"); t.after(() => db.close());
  db.prepare(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
    VALUES('ord_fixture','ORDER-FIXTURE','hash','key','fixture@example.test',?,'[]',100,0,100,'test',1)`).run(JSON.stringify(original));
  db.exec(`INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at)
    VALUES('fo_fixture','ord_fixture','printine','printine','app_fixture','development','ORDER-FIXTURE-P1',1)`);
  db.exec(`INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,external_order_id,app_id,environment,idempotency_key,payload_json,state,printine_order_id,remote_version,created_at,updated_at)
    VALUES('req_fixture','ord_fixture','fo_fixture','ORDER-FIXTURE-P1','app_fixture','development','remote-key','{"external_order_id":"ORDER-FIXTURE-P1"}','accepted','po_fixture',1,1,1)`);
  db.exec("INSERT INTO demo_order_items_metadata(order_id,metadata_json) SELECT id,items_json FROM demo_orders");
  const state = { posts: [], changes: [], recipient: { ...recipient } };
  const receipt = () => ({ id: "po_fixture", app_id: "app_fixture", environment: "development", external_order_id: "ORDER-FIXTURE-P1", order_version: 1, status: "created" });
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (["order-artworks", "order-prices"].some(name => path === resolve(`lib/server/${name}.ts`))) return {};
      if (path === resolve("lib/countries.ts")) return {};
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError, verifySavedConnection: async () => ({ appId: "app_fixture", environment: "development" }),
        printineRequest: async (endpoint, options) => {
          let data;
          if (options?.method === "POST") {
            state.posts.push({ endpoint, body: options.body, headers: options.headers });
            data = { id: "change_fixture", type: "change_recipient", status: "pending_review", order_version: 1 };
          } else if (endpoint.endsWith("/change-capabilities")) data = { order_version: 1, can_request: true, effective_recipient: state.recipient, items: [] };
          else if (endpoint.endsWith("/change-requests")) data = { items: state.changes };
          else data = receipt();
          return { json: async () => ({ data }) };
        } };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  return { db, state, api: load(resolve("lib/server/printine-fulfillment.ts")) };
}

test("separate names preserve multiword and international name boundaries", () => {
  assert.equal(recipientFullName("  斌杰  ", "胡"), "斌杰 胡");
  assert.deepEqual(recipientWithNames(recipient, [{ first_name: original.firstName, last_name: original.lastName }]), { ...recipient, first_name: "Mary Jane", last_name: "van der Berg" });
  assert.deepEqual(recipientWithNames({ name: "Unrecognized Full Name" }, []), { name: "Unrecognized Full Name", first_name: "", last_name: "" });
  assert.throws(() => recipientFullName("", "Surname"), /both first name and last name/);
  assert.throws(() => recipientFullName("A".repeat(100), "B".repeat(100)), /200 characters/);
});

test("legacy full-name payloads and cancellation payloads stay unchanged", () => {
  const legacy = { ...change(), recipient };
  assert.deepEqual(changePayloadForPrintine(legacy), legacy);
  const cancellation = { type: "cancel_items", items: [{ item_id: "item", quantity: 1 }] };
  assert.deepEqual(changePayloadForPrintine(cancellation), cancellation);
});

test("query prefills checkout names without guessing from the full name", async t => {
  const { api, state } = fixture(t);
  const result = await api.queryOrderChanges("ord_fixture", "fo_fixture");
  assert.equal(result.capabilities.effective_recipient.first_name, original.firstName);
  assert.equal(result.capabilities.effective_recipient.last_name, original.lastName);
  state.recipient = { ...recipient, name: "Another Person" };
  const updated = await api.queryOrderChanges("ord_fixture", "fo_fixture");
  assert.equal(updated.capabilities.effective_recipient.first_name, "");
  assert.equal(updated.capabilities.effective_recipient.last_name, "");
});

test("Gateway receives its strict full-name contract while local retries preserve both fields", async t => {
  const { api, db, state } = fixture(t), payload = change();
  await api.requestOrderChange("ord_fixture", "fo_fixture", "submit", payload);
  const saved = JSON.parse(db.prepare("SELECT payload_json FROM printine_change_intents").get().payload_json);
  assert.equal(saved.recipient.first_name, "Mary"); assert.equal(saved.recipient.last_name, "Jane van der Berg");
  const sent = JSON.parse(state.posts[0].body);
  assert.deepEqual(sent.recipient, recipient);
  assert.equal(state.posts[0].headers["Idempotency-Key"], payload.request_key);
  await api.requestOrderChange("ord_fixture", "fo_fixture", "submit", payload);
  assert.equal(state.posts[0].body, state.posts[1].body);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM printine_change_intents").get().n, 1);
  await assert.rejects(api.requestOrderChange("ord_fixture", "fo_fixture", "submit", { ...payload, recipient: { ...payload.recipient, first_name: "Mary Jane", last_name: "van der Berg" } }), cause => cause.status === 409);
  assert.equal(state.posts.length, 2);
});

test("only applied changes replace the original separate names", async t => {
  const { api, state } = fixture(t);
  await api.requestOrderChange("ord_fixture", "fo_fixture", "submit", change());
  state.changes = [{ id: "change_fixture", type: "change_recipient", status: "pending_review", order_version: 1 }];
  let result = await api.queryOrderChanges("ord_fixture", "fo_fixture");
  assert.equal(result.capabilities.effective_recipient.first_name, "Mary Jane");
  state.changes[0].status = "applied";
  result = await api.queryOrderChanges("ord_fixture", "fo_fixture");
  assert.equal(result.capabilities.effective_recipient.first_name, "Mary");
  assert.equal(result.capabilities.effective_recipient.last_name, "Jane van der Berg");
});

test("invalid separate names fail before any intent or Gateway request is created", async t => {
  const { api, db, state } = fixture(t), payload = change(); payload.recipient.first_name = "";
  await assert.rejects(api.requestOrderChange("ord_fixture", "fo_fixture", "submit", payload), cause => cause.status === 422);
  assert.equal(state.posts.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM printine_change_intents").get().n, 0);
});
