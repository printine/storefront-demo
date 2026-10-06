import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const temp = mkdtempSync(join(tmpdir(), "printine-auto-order-"));
const dbPath = join(temp, "store.sqlite");
const key = "pk_dev_auto_smoke_1234567890";
const adminToken = randomBytes(32).toString("base64url");
const guestToken = randomBytes(32).toString("base64url");
const draftId = `cd_${randomUUID()}`;
const preview = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const gatewayCalls = [];
let rejectFirstOrder = true;
let gatewayAppId = "app_auto";
const gateway = createServer(async (request, response) => {
  response.setHeader("content-type", "application/json");
  if (request.headers.authorization !== `Bearer ${key}`) {
    response.writeHead(401); response.end(JSON.stringify({ error: { message: "Invalid key" } })); return;
  }
  if (request.url === "/v1/key-info") {
    response.end(JSON.stringify({ data: { appId: gatewayAppId, workspaceId: "ws_auto", environment: "development", scopes: ["models:read", "orders:write", "orders:read"] } })); return;
  }
  if (request.url === "/v1/orders" && request.method === "POST") {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    gatewayCalls.push({ key: request.headers["idempotency-key"], raw });
    if (rejectFirstOrder) {
      rejectFirstOrder = false;
      response.writeHead(503); response.end(JSON.stringify({ error: { message: "Temporary Sandbox outage" } })); return;
    }
    response.end(JSON.stringify({ data: { id: "pfc_auto_1", app_id: "app_auto", environment: "development", external_order_id: JSON.parse(raw).external_order_id, status: "created", order_version: 1, production_ready: false } })); return;
  }
  response.writeHead(404); response.end(JSON.stringify({ error: { message: "Not found" } }));
});
const portProbe = createServer();
let child;
let serverLog = "";
try {
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => portProbe.listen(0, "127.0.0.1", resolve));
  const appPort = portProbe.address().port;
  await new Promise((resolve) => portProbe.close(resolve));
  const base = `http://127.0.0.1:${appPort}`;
  const db = new DatabaseSync(dbPath);
  db.exec(readFileSync("db/schema.sql", "utf8"));
  const now = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,created_at,updated_at) VALUES('owner','Smoke Owner','smoke@example.com','unused','owner',?,?)").run(now, now);
  db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,'owner',?,?)").run(createHash("sha256").update(adminToken).digest("hex"), now, now + 3600);
  db.prepare("INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,slug,status,created_at,updated_at) VALUES('prd_auto','model','full_custom','model_auto',1,'app_auto','development','Custom sample','custom-sample','published',?,?)").run(now, now);
  db.prepare("INSERT INTO store_product_variants(id,product_id,source_variant_id,title,sku,price_cents) VALUES('var_auto','prd_auto','source_variant_auto','Default','AUTO-1',2000)").run();
  db.prepare("INSERT INTO store_products(id,source_kind,customization_mode,title,slug,status,created_at,updated_at) VALUES('prd_manual','manual','standard','Manual sample','manual-sample','published',?,?)").run(now, now);
  db.prepare("INSERT INTO store_product_variants(id,product_id,title,sku,price_cents) VALUES('var_manual','prd_manual','Default','MANUAL-1',1000)").run();
  db.prepare("INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,revision,created_at,updated_at) VALUES(?,'guest',?,'prd_auto','var_auto','model_auto',1,'app_auto','development','[]',?,2,?,?)")
    .run(draftId, createHash("sha256").update(guestToken).digest("hex"), JSON.stringify({ placements: [] }), now, now);
  db.prepare("INSERT INTO customization_previews(draft_id,revision,owner_kind,owner_id,product_id,variant_id,mime_type,bytes,created_at) VALUES(?,2,'guest',?,'prd_auto','var_auto','image/png',?,?)")
    .run(draftId, createHash("sha256").update(guestToken).digest("hex"), preview, now);
  db.close();

  child = spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", String(appPort)], {
    env: { ...process.env, PRINTINE_DB_PATH: dbPath, PRINTINE_API_BASE_URL: `http://127.0.0.1:${gateway.address().port}`, PRINTINE_CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("hex") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => { serverLog += chunk; });
  child.stderr.on("data", (chunk) => { serverLog += chunk; });
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try { ready = (await fetch(`${base}/api/admin/printine/connection`)).status === 401; if (ready) break; } catch { /* Startup is still in progress. */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, `Storefront did not start: ${serverLog.slice(-1000)}`);
  const call = async (path, body, cookie = "") => {
    const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-printine-request": "1", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const connected = await call("/api/admin/printine/connection", { action: "connect", apiKey: key }, `printine_admin_session=${adminToken}`);
  assert.equal(connected.status, 200, JSON.stringify(connected.data));
  const cart = [
    { productId: "prd_auto", variantId: "var_auto", quantity: 1, personalizationMode: "full_custom", designSessionId: draftId, designReference: "2" },
    { productId: "prd_manual", variantId: "var_manual", quantity: 1 },
  ];
  const guestCookie = `printine_customization_guest=${guestToken}`;
  const quote = await call("/api/store/shipping/quotes", { cart, destination: { countryCode: "US", state: "NY", postal: "10001" } }, guestCookie);
  assert.equal(quote.status, 200, JSON.stringify(quote.data));
  assert.ok(quote.data.options.length);
  const checkout = { cart, quoteId: quote.data.options[0].quoteId, email: "sandbox@example.com", address: { firstName: "Sandbox", lastName: "Buyer", country: "US", address1: "1 Test Street", city: "New York", state: "NY", postal: "10001" }, idempotencyKey: `idem_${randomUUID()}`, accessToken: `gst_${randomUUID()}` };
  const first = await call("/api/store/orders", checkout, guestCookie);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(gatewayCalls.length, 1);
  const snapshot = new DatabaseSync(dbPath);
  const failed = snapshot.prepare("SELECT state,idempotency_key,payload_json FROM printine_order_requests WHERE order_id=?").get(first.data.order.id);
  assert.equal(failed.state, "failed");
  assert.equal(JSON.parse(failed.payload_json).items.length, 1);
  assert.equal(JSON.parse(failed.payload_json).items[0].external_item_id, "0");
  const groups = snapshot.prepare(`SELECT f.id, f.provider, f.external_order_id, l.item_index, l.quantity
    FROM demo_fulfillment_orders f JOIN demo_fulfillment_order_lines l ON l.fulfillment_order_id = f.id
    WHERE f.order_id = ? ORDER BY l.item_index`).all(first.data.order.id);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(({ provider, item_index, quantity }) => ({ provider, item_index, quantity })), [
    { provider: "printine", item_index: 0, quantity: 1 },
    { provider: "store", item_index: 1, quantity: 1 },
  ]);
  assert.equal(JSON.parse(failed.payload_json).external_order_id, groups[0].external_order_id);
  assert.equal(first.data.order.fulfillments.length, 2);
  gatewayAppId = "app_other";
  const replaced = await call("/api/admin/printine/connection", { action: "connect", apiKey: key }, `printine_admin_session=${adminToken}`);
  assert.equal(replaced.status, 200, JSON.stringify(replaced.data));
  const wrongApp = await call(`/api/admin/orders/${first.data.order.id}/printine`, { action: "submit", fulfillmentOrderId: groups[0].id }, `printine_admin_session=${adminToken}`);
  assert.equal(wrongApp.status, 409);
  assert.match(wrongApp.data.error, /belongs to Printine App app_auto.*connected App is app_other/);
  assert.equal(gatewayCalls.length, 1);
  gatewayAppId = "app_auto";
  const restored = await call("/api/admin/printine/connection", { action: "connect", apiKey: key }, `printine_admin_session=${adminToken}`);
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
  // Switching Apps intentionally unpublishes imported products; republish this isolated fixture for the later checkout assertion.
  snapshot.prepare("UPDATE store_products SET status='published' WHERE id='prd_auto'").run();
  const addressChange = await fetch(`${base}/api/admin/orders/${first.data.order.id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-printine-request": "1", cookie: `printine_admin_session=${adminToken}` }, body: JSON.stringify({ address: { ...checkout.address, address2: "", phone: "" } }) });
  assert.equal(addressChange.status, 400);
  assert.match((await addressChange.json()).error, /frozen for Printine fulfillment/);
  const second = await call("/api/store/orders", checkout, guestCookie);
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal(second.data.order.id, first.data.order.id);
  assert.equal(gatewayCalls.length, 2);
  assert.equal(gatewayCalls[0].key, gatewayCalls[1].key);
  assert.equal(gatewayCalls[0].raw, gatewayCalls[1].raw);
  const accepted = snapshot.prepare("SELECT state,printine_order_id,idempotency_key,payload_json FROM printine_order_requests WHERE order_id=?").get(first.data.order.id);
  assert.equal(accepted.state, "accepted");
  assert.equal(accepted.printine_order_id, "pfc_auto_1");
  assert.equal(accepted.idempotency_key, failed.idempotency_key);
  assert.equal(accepted.payload_json, failed.payload_json);
  assert.equal(snapshot.prepare("SELECT COUNT(*) AS count FROM demo_orders").get().count, 1);
  const manual = await call(`/api/admin/orders/${first.data.order.id}/fulfillment`, { action: "fulfill", tracking: [{ number: "STORE-123", carrier: "Demo carrier" }] }, `printine_admin_session=${adminToken}`);
  assert.equal(manual.status, 200, JSON.stringify(manual.data));
  assert.equal(manual.data.fulfillment.status, "fulfilled");
  assert.equal(snapshot.prepare("SELECT fulfillment_status FROM demo_fulfillment_orders WHERE id=?").get(groups[0].id).fulfillment_status, "unfulfilled");
  assert.equal(snapshot.prepare("SELECT fulfillment_status FROM demo_fulfillment_orders WHERE id=?").get(groups[1].id).fulfillment_status, "fulfilled");
  const partial = await fetch(`${base}/api/store/orders/${first.data.order.orderNo}?access_token=${checkout.accessToken}`);
  assert.equal(partial.status, 200);
  const partialData = await partial.json();
  assert.equal(partialData.order.fulfillmentStatus, "partially_fulfilled");
  snapshot.prepare("UPDATE customization_previews SET bytes=? WHERE draft_id=?").run(Buffer.alloc(550001), draftId);
  const nextQuote = await call("/api/store/shipping/quotes", { cart, destination: { countryCode: "US", state: "NY", postal: "10001" } }, guestCookie);
  assert.equal(nextQuote.status, 200);
  const oversized = await call("/api/store/orders", { ...checkout, quoteId: nextQuote.data.options[0].quoteId, idempotencyKey: `idem_${randomUUID()}`, accessToken: `gst_${randomUUID()}` }, guestCookie);
  assert.equal(oversized.status, 422);
  assert.equal(snapshot.prepare("SELECT COUNT(*) AS count FROM demo_orders").get().count, 1);
  assert.equal(gatewayCalls.length, 2);
  snapshot.close();
  console.log("Automatic Sandbox order smoke passed: mixed cart split, independent manual fulfillment, partial parent status, remote retry, address freeze and oversized preview rollback.");
} catch (error) {
  console.error(error);
  console.error(serverLog.slice(-2000));
  process.exitCode = 1;
} finally {
  child?.kill("SIGTERM");
  if (gateway.listening) await new Promise((resolve) => gateway.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
