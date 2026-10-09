import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const secret = "whsec_disposable_fixture_secret_only";
function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); db.exec("PRAGMA foreign_keys=ON"); t.after(() => db.close());
  db.prepare("INSERT INTO printine_webhook_settings VALUES(1,'app_fixture','development',?,1)").run(secret);
  const state = { actor: { role: "owner" }, connection: { connected: true, appId: "app_fixture", environment: "development" } };
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = (id) => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/auth.ts")) return { adminFromRequest: () => state.actor };
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError, connectionStatus: () => state.connection,
        revealCredential: (value) => value, protectCredential: (value) => value, verifySavedConnection: () => { throw new Error("Balance gateway unavailable"); } };
      if (["order-artworks", "order-prices"].some((name) => path === resolve(`lib/server/${name}.ts`))) return {};
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  const logs = load(resolve("lib/server/webhook-logs.ts"));
  const receive = load(resolve("lib/server/printine-fulfillment.ts")).receiveWebhook;
  function send(payload, timestamp = Math.floor(Date.now() / 1000)) {
    const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
    return receive(raw, `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex")}`);
  }
  function order(pending = false) {
    db.exec(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
      VALUES('ord_fixture','ORDER-FIXTURE','hash','key','fixture@example.test','{}','[]',100,0,100,'test',1)`);
    db.prepare(`INSERT INTO printine_order_requests(id,order_id,external_order_id,app_id,environment,idempotency_key,payload_json,state,printine_order_id,remote_version,receipt_json,created_at,updated_at)
      VALUES('req_fixture','ord_fixture','ORDER-FIXTURE-P1','app_fixture','development','remote-key','{}',?,?,?,'{}',1,1)`).run(pending ? 'pending' : 'accepted', pending ? null : 'po_fixture', pending ? 0 : 1);
  }
  return { db, logs, receive, send, state, load, order };
}
const event = (overrides = {}) => ({ event_id: "evt_fixture", type: "order.production.started", app_id: "app_fixture", environment: "development", order_id: "po_fixture", external_order_id: "ORDER-FIXTURE-P1", order_version: 2, data: { status: "production" }, ...overrides });
const testEvent = { id: "evt_test", type: "order.created", test: true, data: { order_id: "test_order_preview", private_customer_field: "do-not-log-this" } };
const request = (url, body = null, headers = {}) => ({ nextUrl: new URL(url), headers: new Headers(headers), json: async () => body });

test("the real Developer Center test contract logs verified success without changing orders", (t) => {
  const { db, send, logs } = fixture(t);
  assert.deepEqual(send(testEvent), { received: true, test: true });
  const result = logs.listWebhookLogs(new URLSearchParams()); const log = result.logs[0];
  assert.equal(log.httpStatus, 200); assert.equal(log.signature, "verified"); assert.equal(log.eventId, "evt_test"); assert.equal(log.outcome, "test");
  assert.equal(result.summary.latestTest.id, log.id); assert.equal(result.summary.accepted, 1); assert.equal(result.webhook.configured, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM demo_orders").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM printine_received_events").get().n, 0);
  assert.doesNotMatch(JSON.stringify(result), /do-not-log-this|whsec_|secret_encrypted|payload_json/);
});
test("invalid signatures are logged but untrusted event IDs are not treated as verified data", (t) => {
  const { receive, logs, send } = fixture(t);
  assert.throws(() => receive(JSON.stringify(testEvent), "t=1,v1=" + "0".repeat(64)), (cause) => cause.status === 401);
  assert.throws(() => send(testEvent, Math.floor(Date.now() / 1000) - 301), (cause) => cause.status === 401);
  assert.throws(() => receive(JSON.stringify(testEvent), `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`), (cause) => cause.status === 401);
  const result = logs.listWebhookLogs(new URLSearchParams("result=failed"));
  assert.equal(result.total, 3); assert.equal(result.summary.rejected, 3);
  result.logs.forEach((log) => { assert.equal(log.signature, "rejected"); assert.equal(log.eventId, null); assert.equal(log.outcome, "rejected"); });
});
test("configuration, malformed JSON and App mismatches return useful logged reasons", (t) => {
  const { send, logs, db, state } = fixture(t);
  assert.throws(() => send("null"), (cause) => cause.status === 422);
  assert.throws(() => send("{"), (cause) => cause.status === 422);
  assert.throws(() => send({...testEvent, app_id:"another_app"}), (cause) => cause.status === 403);
  state.connection.appId = "another_app";
  assert.throws(() => send(testEvent), (cause) => cause.status === 403);
  state.connection.appId = "app_fixture";
  db.exec("DELETE FROM printine_webhook_settings");
  assert.throws(() => send(testEvent), (cause) => cause.status === 503);
  assert.deepEqual(logs.listWebhookLogs(new URLSearchParams()).logs.map((log) => log.code), ["not_configured", "app_disconnected", "app_mismatch", "invalid_json", "invalid_event"]);
});
test("fulfilled order updates are idempotent, version ordered and order identity checked", (t) => {
  const { order, send, db, logs } = fixture(t); order();
  assert.equal(send(event()).received, true);
  assert.equal(db.prepare("SELECT remote_version FROM printine_order_requests").get().remote_version, 2);
  send(event()); send(event({ event_id: "evt_older", order_version: 1, data: { status:"created" } }));
  assert.equal(db.prepare("SELECT remote_status FROM printine_order_requests").get().remote_status, "production");
  assert.throws(() => send(event({ data: {status:"shipped"} })), (cause) => cause.status === 409);
  assert.throws(() => send(event({event_id:"evt_wrong",order_id:"po_wrong"})), (cause) => cause.status === 409);
  assert.throws(() => send(event({event_id:"evt_missing",external_order_id:"MISSING"})), (cause) => cause.status === 404);
  const result = logs.listWebhookLogs(new URLSearchParams());
  assert.deepEqual(result.logs.map((log) => log.outcome), ["rejected", "rejected", "rejected", "stale", "duplicate", "applied"]);
  assert.equal(result.logs.at(-1).orderId, "ord_fixture");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM printine_received_events").get().n, 2);
});
test("funding notifications update merchant receipts without advancing production or overwriting newer funds", (t) => {
  const { order, send, db } = fixture(t); order();
  const funding = { simulation: true, status: "awaiting_funds", review_required: false, currency: "USD", required_minor: 2500, reserved_minor: 0, captured_minor: 0, refunded_minor: 0, version: 2 };
  send(event({ event_id: "fund_wait", type: "order.funding.updated", data: { status: "created", funding } }));
  let row = db.prepare("SELECT remote_status,receipt_json FROM printine_order_requests").get(); assert.equal(row.remote_status, "created"); assert.equal(JSON.parse(row.receipt_json).funding.status, "awaiting_funds");
  send(event({ event_id: "fund_reserved", type: "order.funding.updated", order_version: 3, data: { status: "created", funding: { ...funding, status: "reserved", reserved_minor: 2500, version: 3 } } }));
  send(event({ event_id: "fund_stale", type: "order.funding.updated", data: { status: "created", funding } }));
  row = db.prepare("SELECT remote_status,receipt_json FROM printine_order_requests").get(); assert.equal(JSON.parse(row.receipt_json).funding.status, "reserved"); assert.equal(row.remote_status, "created");
  assert.throws(() => send(event({ event_id: "fund_invalid", order_version: 4, data: { status: "created", funding: { ...funding, required_minor: -1 } } })), (cause) => cause.status === 422);
  assert.equal(db.prepare("SELECT remote_version FROM printine_order_requests").get().remote_version, 3);
});
test("events arriving before submission receipts are logged as queued and retained", (t) => {
  const { order, send, db, logs } = fixture(t); order(true); send(event());
  assert.equal(logs.listWebhookLogs(new URLSearchParams()).logs[0].outcome, "queued");
  assert.equal(db.prepare("SELECT applied FROM printine_received_events").get().applied, 0);
  assert.equal(db.prepare("SELECT remote_version FROM printine_order_requests").get().remote_version, 0);
});
test("unexpected processing failures return 500 and do not leak underlying error text", async (t) => {
  const { order, db, load, logs } = fixture(t); order(); db.exec("UPDATE printine_order_requests SET receipt_json='not-json'");
  const raw = JSON.stringify(event()); const timestamp = Math.floor(Date.now() / 1000);
  const response = await load(resolve("app/api/printine/webhook/route.ts")).POST(new Request("http://localhost/api/printine/webhook", {method:"POST",body:raw,headers:{"printine-signature":`t=${timestamp},v1=${createHmac('sha256',secret).update(`${timestamp}.${raw}`).digest('hex')}`}}));
  assert.equal(response.status, 500); assert.equal(logs.listWebhookLogs(new URLSearchParams()).logs[0].outcome, "failed");
  assert.equal(db.prepare("SELECT remote_version FROM printine_order_requests").get().remote_version, 1);
  assert.doesNotMatch(JSON.stringify(await response.json()), /not-json|SyntaxError/);
});
test("receiver bounds actual bytes, including chunked bodies, before reading unlimited input", async (t) => {
  const { load, logs, send } = fixture(t); const route = load(resolve("app/api/printine/webhook/route.ts"));
  const response = await route.POST(new Request("http://localhost/api/printine/webhook", {method:"POST",body:"x".repeat(20001)}));
  assert.equal(response.status, 413);
  assert.throws(() => send("中".repeat(7000)), (cause) => cause.status === 413);
  assert.equal(logs.listWebhookLogs(new URLSearchParams()).total, 2);
});
test("log APIs require owner/admin and work even when the remote balance service fails", async (t) => {
  const { load, state, send } = fixture(t); send(testEvent);
  const route = load(resolve("app/api/admin/printine/webhooks/route.ts")); const req = request("http://localhost/api/admin/printine/webhooks");
  state.actor = null; assert.equal(route.GET(req).status, 401);
  state.actor = {role:"staff"}; assert.equal(route.GET(req).status, 403);
  state.actor = {role:"admin"}; const result = route.GET(req); assert.equal(result.status, 200); assert.match(result.headers.get("cache-control"), /no-store/);
  assert.equal((await result.json()).summary.latestTest.outcome, "test");
  assert.equal((await route.POST(request(req.nextUrl.href, {signingSecret:secret}, {"content-type":"application/json","x-printine-request":"1","origin":"https://other.test"}))).status, 403);
});
test("history is searchable and paginated; the last test is scoped to the connected App", (t) => {
  const { send, db, logs, state } = fixture(t);
  for (let i=0;i<28;i++) send({...testEvent,id:`evt_${i}`});
  const result = logs.listWebhookLogs(new URLSearchParams("result=test&page=2"));
  assert.equal(result.total,28); assert.equal(result.logs.length,3); assert.equal(result.page,2);
  assert.equal(logs.listWebhookLogs(new URLSearchParams("q=evt_25")).total,1);
  assert.equal(logs.listWebhookLogs(new URLSearchParams("q=%25")).total,0);
  assert.equal(logs.listWebhookLogs(new URLSearchParams("size=5")).logs.length,5);
  db.exec("UPDATE printine_webhook_settings SET app_id='app_other'"); state.connection.appId='app_other';
  assert.equal(logs.listWebhookLogs(new URLSearchParams()).summary.latestTest,null);
});
test("a changed signing-secret configuration requires a new test confirmation", (t) => {
  const { send, db, logs } = fixture(t); send(testEvent);
  db.prepare("UPDATE printine_webhook_settings SET updated_at=?").run(Math.floor(Date.now()/1000)+1);
  assert.equal(logs.listWebhookLogs(new URLSearchParams()).summary.latestTest,null);
  assert.equal(logs.listWebhookLogs(new URLSearchParams()).total,1);
});
test("30 day and record-cap retention never deletes fulfillment deduplication records", (t) => {
  const { send, order, logs, db } = fixture(t); order(); send(event()); send(testEvent);
  db.exec("UPDATE printine_webhook_logs SET received_at=1");
  assert.equal(logs.listWebhookLogs(new URLSearchParams()).total,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM printine_received_events").get().n,1);
  const statement = db.prepare("INSERT INTO printine_webhook_logs(id,received_at,duration_ms,http_status,outcome,signature,code,message) VALUES(?,?,0,200,'test','verified','test_accepted','ok')");
  db.exec("BEGIN"); for(let i=0;i<5001;i++) statement.run(`log_${i}`,Math.floor(Date.now()/1000)); db.exec("COMMIT");
  assert.equal(logs.listWebhookLogs(new URLSearchParams()).total,5000);
  assert.equal(db.prepare("SELECT 1 FROM printine_webhook_logs WHERE id='log_0'").get(),undefined);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM printine_received_events").get().n,1);
});
