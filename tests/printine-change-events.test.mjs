import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const original = { firstName: "Mary Jane", lastName: "van der Berg" };
const recipient = { name: "Mary Jane van der Berg", country_code: "GB", address1: "12 Example St", address2: "", city: "London", province: "", postal_code: "SW1A 1AA", phone: "", email: "fixture@example.test" };
const change = () => ({ request_key: "recipient-fixture-key", type: "change_recipient", expected_order_version: 1, reason: "Correct recipient", recipient: { ...recipient, first_name: "Mary", last_name: "Jane van der Berg" } });

function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); db.exec("PRAGMA foreign_keys=ON"); t.after(() => db.close());
  db.prepare(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
    VALUES('ord_fixture','ORDER-FIXTURE','hash','key','fixture@example.test',?,'[{"title":"Fixture shoe"}]',100,0,100,'test',1)`).run(JSON.stringify(original));
  db.exec(`INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at)
    VALUES('fo_fixture','ord_fixture','printine','printine','app_fixture','development','ORDER-FIXTURE-P1',1)`);
  db.exec(`INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,external_order_id,app_id,environment,idempotency_key,payload_json,state,printine_order_id,remote_version,created_at,updated_at)
    VALUES('req_fixture','ord_fixture','fo_fixture','ORDER-FIXTURE-P1','app_fixture','development','remote-key','{"external_order_id":"ORDER-FIXTURE-P1"}','accepted','po_fixture',1,1,1)`);
  db.exec("INSERT INTO demo_order_items_metadata(order_id,metadata_json) SELECT id,items_json FROM demo_orders");
  const state = { posts: [], changes: [], recipient: { ...recipient }, version: 1, postResult: null, error: null };
  const receipt = () => ({ id: "po_fixture", app_id: "app_fixture", environment: "development", external_order_id: "ORDER-FIXTURE-P1", order_version: state.version, status: "created", items: [{ id: "item_fixture", external_item_id: "0" }] });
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
            if (state.error) throw new PrintineApiError(state.error.message, state.error.status);
            data = state.postResult || remoteChange();
          } else if (endpoint.endsWith("/change-capabilities")) data = { order_version: state.version, can_request: true, effective_recipient: state.recipient, items: [] };
          else if (endpoint.endsWith("/change-requests")) data = { items: state.changes };
          else data = receipt();
          return { json: async () => ({ data }) };
        } };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  return { db, state, api: load(resolve("lib/server/printine-fulfillment.ts")), events: load(resolve("lib/server/printine-change-events.ts")) };
}

const created = "2026-10-07T10:00:00.000Z";
const remoteChange = (overrides = {}) => ({ id: "11111111-1111-4111-8111-111111111111", type: "change_recipient", status: "pending_review", request_version: 1, order_version: 1,
  reason: "Correct recipient", result_reason: null, created_at: created, updated_at: created, recipient, ...overrides });
const cancellation = (overrides = {}) => remoteChange({ type: "cancel_items", items: [{ item_id: "item_fixture", quantity: 1 }], recipient: undefined, ...overrides });
const webhook = (version, status, at, overrides = {}) => ({ app_id: "app_fixture", environment: "development", order_id: "po_fixture", order_version: version,
  occurred_at: at, data: { change_summary: { active: null, latest: { id: remoteChange().id, type: "change_recipient", status, request_version: version }, recipient_version: 0 } }, ...overrides });

test("accepted submissions retain their actor, original time and a single timeline entry across retries", async t => {
  const { api, events, state, db } = fixture(t);
  await api.requestOrderChange("ord_fixture", "fo_fixture", "submit", change(), undefined, "First merchant");
  let rows = events.listPrintineChangeEvents("ord_fixture");
  assert.equal(rows.length, 1); assert.equal(rows[0].action, "submit"); assert.equal(rows[0].actorName, "First merchant");
  assert.equal(rows[0].createdAt, Date.parse(created) / 1000);
  state.postResult = remoteChange({ status: "rejected", request_version: 2, result_reason: "Already in production", updated_at: "2026-10-07T10:02:00Z" });
  await api.requestOrderChange("ord_fixture", "fo_fixture", "submit", change(), undefined, "Retry merchant");
  rows = events.listPrintineChangeEvents("ord_fixture");
  assert.equal(rows.length, 2); assert.equal(rows[0].status, "rejected"); assert.equal(rows[0].resultReason, "Already in production");
  assert.equal(rows[1].actorName, "First merchant");
  assert.equal(JSON.parse(db.prepare("SELECT response_json FROM printine_change_intents").get().response_json).request_version, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM printine_change_intents").get().n, 1);
});

test("confirmation has its own revision and actor without duplicated refresh events", async t => {
  const { api, events, state } = fixture(t);
  await api.requestOrderChange("ord_fixture", "fo_fixture", "submit", change(), undefined, "Owner");
  state.postResult = remoteChange({ status: "awaiting_provider", request_version: 3, updated_at: "2026-10-07T10:03:00Z" });
  await api.requestOrderChange("ord_fixture", "fo_fixture", "confirm", { request_key: "confirm-fixture-key", request_version: 2, reason: "Confirmed proposal" }, remoteChange().id, "Admin");
  const first = events.listPrintineChangeEvents("ord_fixture");
  assert.deepEqual(first.map(e => [e.action, e.actorName]), [["confirm", "Admin"], ["submit", "Owner"]]);
  assert.deepEqual(events.listPrintineChangeEvents("ord_fixture"), first);
});

test("withdrawing a pending request records the withdrawal separately from submission", async t => {
  const { api, events, state } = fixture(t);
  await api.requestOrderChange("ord_fixture", "fo_fixture", "submit", change(), undefined, "Owner");
  state.postResult = remoteChange({ status: "withdrawn", request_version: 2, result_reason: "Withdraw proposal", updated_at: "2026-10-07T10:04:00Z" });
  await api.requestOrderChange("ord_fixture", "fo_fixture", "withdraw", { request_key: "withdraw-fixture-key", request_version: 1, reason: "Withdraw proposal" }, remoteChange().id, "Manager");
  const rows = events.listPrintineChangeEvents("ord_fixture");
  assert.deepEqual(rows.map(e => [e.action, e.actorName]), [["withdraw", "Manager"], ["submit", "Owner"]]);
  assert.equal(rows[0].resultReason, "Withdraw proposal");
});

test("private reconciliation backfills creation and decision and retains earlier observed revisions", async t => {
  const { api, events, state } = fixture(t);
  state.changes = [cancellation({ status: "awaiting_confirmation", request_version: 2, updated_at: "2026-10-07T10:01:00Z" })];
  await api.queryOrderChanges("ord_fixture", "fo_fixture");
  state.changes = [cancellation({ status: "rejected", request_version: 3, result_reason: "Production has started", updated_at: "2026-10-07T10:02:00Z" })];
  let result = await api.queryOrderChanges("ord_fixture", "fo_fixture");
  assert.deepEqual(result.timeline_events.map(e => e.requestVersion), [3, 2, 1]);
  assert.equal(result.timeline_events[0].resultReason, "Production has started");
  assert.equal(result.timeline_events[0].detail, "Fixture shoe × 1");
  result = await api.queryOrderChanges("ord_fixture", "fo_fixture");
  assert.equal(result.timeline_events.length, 3);
  events.recordPrintineChange("req_fixture", state.changes[0]);
  assert.equal(events.listPrintineChangeEvents("ord_fixture").length, 3);
});

test("signed minimal events are deduplicated, backfilled and enriched with the private rejection reason", t => {
  const { events, db } = fixture(t);
  const decision = webhook(3, "rejected", "2026-10-07T10:03:00Z");
  events.recordPrintineChangeWebhook("req_fixture", decision);
  events.recordPrintineChangeWebhook("req_fixture", decision);
  events.recordPrintineChangeWebhook("req_fixture", webhook(2, "awaiting_confirmation", "2026-10-07T10:02:00Z"));
  events.recordPrintineChange("req_fixture", remoteChange({ request_version: 3, status: "rejected", result_reason: "Shipping cannot be stopped", updated_at: decision.occurred_at }));
  // An out-of-order webhook must not erase the privately fetched reason.
  events.recordPrintineChangeWebhook("req_fixture", decision);
  let rows = events.listPrintineChangeEvents("ord_fixture");
  assert.deepEqual(rows.map(e => e.requestVersion), [3, 2, 1]); assert.equal(rows[0].resultReason, "Shipping cannot be stopped");
  db.prepare("INSERT INTO printine_received_events(event_id,request_id,order_version,payload_hash,payload_json,applied,created_at) VALUES('existing','req_fixture',4,'fixture',?,1,1)").run(JSON.stringify(webhook(4, "applied", "2026-10-07T10:04:00Z")));
  rows = events.listPrintineChangeEvents("ord_fixture");
  assert.equal(rows[0].status, "applied"); assert.equal(rows.length, 4);
  assert.deepEqual(events.listPrintineChangeEvents("ord_fixture"), rows);
});

test("unaccepted API errors and events without real timestamps never fabricate fulfillment history", async t => {
  const { api, events, db, state } = fixture(t);
  state.error = { message: "Version conflict", status: 409 };
  await assert.rejects(api.requestOrderChange("ord_fixture", "fo_fixture", "submit", change()), e => e.status === 409);
  assert.equal(events.listPrintineChangeEvents("ord_fixture").length, 0);
  events.recordPrintineChangeWebhook("req_fixture", webhook(2, "applied", undefined));
  events.recordPrintineChange("req_fixture", { ...remoteChange(), created_at: "invalid", updated_at: undefined });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM printine_change_events").get().n, 0);
});

test("history is scoped to the local order and old events from another remote order cannot populate it", t => {
  const { events, db } = fixture(t);
  db.prepare("INSERT INTO printine_received_events(event_id,request_id,order_version,payload_hash,payload_json,applied,created_at) VALUES('wrong','req_fixture',2,'fixture',?,1,1)").run(JSON.stringify(webhook(2, "rejected", "2026-10-07T10:02:00Z", { order_id: "another_order" })));
  assert.equal(events.listPrintineChangeEvents("ord_fixture").length, 0);
  events.recordPrintineChange("req_fixture", remoteChange());
  assert.equal(events.listPrintineChangeEvents("another_order").length, 0);
  assert.equal(events.listPrintineChangeEvents("ord_fixture").length, 1);
});
