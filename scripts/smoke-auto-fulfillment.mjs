import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { hashPassword } from "../lib/server/password.ts";

const temp = mkdtempSync(join(tmpdir(), "printine-auto-order-"));
const dbPath = join(temp, "store.sqlite");
const key = "pk_dev_auto_smoke_1234567890";
const adminToken = randomBytes(32).toString("base64url");
const password = randomBytes(24).toString("base64url");
const guestToken = randomBytes(32).toString("base64url");
const draftId = `cd_${randomUUID()}`;
const preview = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const gatewayCalls = [];
const unexpectedRoutes = [];
let rejectFirstOrder = true;
let rejectNextOrder = false;
let contextReads = 0;
let releaseFirstOrder;
const firstOrderGate = new Promise(resolve => { releaseFirstOrder = resolve; });
let gatewayAppId = "app_auto";
let lastOrderBody;
const templateAsset = "/v1/design-products/work_easy/customization-assets/image.png?revision=4";
const easyDesign = { front: { workspaceMetadata: { width: 1600, height: 1600 }, objects: [
  { id: "image", type: "image", src: templateAsset, originSrc: templateAsset, source: { kind: "approved_design_asset", assetId: "image.png" } },
  { id: "text", type: "text", text: "Hello", customConfig: { maxCount: 50 } },
] } };
const customization = { fields: [{ placementId: "front", layer_id: "text", type: "text", label: "Your text", max_length: 50,
  permissions: { edit: true, color: false, font: false, move: false, resize: false, rotate: false } }] };
const easyContext = { schemaVersion: 1, mode: "easy_customize", workId: "work_easy", revision: 4, modelId: "model_easy", modelVersion: 3,
  model: { id: "model_easy", frozenVersion: 3, variants: [{ id: "source_easy_one", name: "ONESIZE", optionValues: { Size: "ONESIZE" } }] },
  manifest: { id: "model_easy", version: 3, variants: [{ id: "source_easy_one" }],
    placements: [{ id: "front", name: "Front", widthMm: 200, heightMm: 200, maskAssetId: "mask", maskUrl: templateAsset }],
    views: [{ id: "studio", name: "Studio", sourceAssetId: "background", sourceUrl: templateAsset,
      layers: [{ role: "background", assetId: "background", assetUrl: templateAsset, frame: { x: 0, y: 0, width: 1600, height: 1600 } }] }] },
  designReference: { modelId: "model_easy", modelVersion: 3, design_data: easyDesign }, customization, approvedCustomization: customization, permissionIssues: [], editable: true,
  assets: [{ id: "image.png", url: templateAsset, mime: "image/png", role: "image" },
    { id: "mask", url: templateAsset, mime: "image/png", role: "model" }, { id: "background", url: templateAsset, mime: "image/png", role: "model" }] };
const remoteReceipt = () => ({ id: gatewayCalls.length > 2 ? "pfc_auto_2" : "pfc_auto_1", app_id: "app_auto", environment: "development", external_order_id: lastOrderBody.external_order_id,
  status: "created", order_version: 1, production_ready: false,
  items: lastOrderBody.items.map(item => ({ id: `item_${item.external_item_id}`, external_item_id: item.external_item_id,
    model_id: item.model_id, model_version: item.model_version, source_variant_id: item.variant_id })) });
const archives = new Map();
const preparations = new Map();
const commercialSnapshots = new Map();
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
function canonicalDocument(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalDocument).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalDocument(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}
const gateway = createServer(async (request, response) => {
  response.setHeader("content-type", "application/json");
  if (request.headers.authorization !== `Bearer ${key}`) {
    response.writeHead(401); response.end(JSON.stringify({ error: { message: "Invalid key" } })); return;
  }
  if (request.url === "/v1/key-info") {
    response.end(JSON.stringify({ data: { appId: gatewayAppId, workspaceId: "ws_auto", environment: "development", scopes: ["models:read", "orders:write", "orders:read"] } })); return;
  }
  const archiveRoute = /^\/v1\/orders\/design-assets\/([a-f0-9]{64})(?:\/(artwork-manifest|artworks\/([a-f0-9]{64})|seal))?$/.exec(request.url);
  if (archiveRoute) {
    try {
      const [, sha, action, artworkSha] = archiveRoute;
      const archive = archives.get(sha);
      if (!action && request.method === "PUT") {
        assert.equal(request.headers["content-encoding"], "gzip");
        const compressed = await readBody(request);
        const document = gunzipSync(compressed);
        assert.equal(digest(canonicalDocument(JSON.parse(document))), sha);
        const receipt = { schema_version: 1, asset_id: archive?.receipt.asset_id ?? `fda_${randomUUID()}`,
          design_sha256: sha, byte_length: document.length, file_sha256: digest(compressed) };
        if (!archive) archives.set(sha, { receipt, design: JSON.parse(document), artworks: new Map() });
        response.end(JSON.stringify({ data: receipt })); return;
      }
      assert.ok(archive, "Design document must be archived first");
      if (action === "artwork-manifest" && request.method === "POST") {
        const manifest = JSON.parse(await readBody(request));
        assert.equal(manifest.design_sha256, sha);
        assert.equal(manifest.schema_version, 1);
        assert.ok(manifest.faces.length);
        if (archive.manifest) assert.deepEqual(manifest, archive.manifest);
        archive.manifest = manifest;
        response.end(JSON.stringify({ data: { registered: true } })); return;
      }
      if (artworkSha && request.method === "PUT") {
        const artwork = archive.manifest.artworks.find(item => item.sha256 === artworkSha);
        assert.ok(artwork, "Original must appear in the registered manifest");
        const bytes = await readBody(request);
        assert.equal(request.headers["content-type"], artwork.mime_type);
        assert.equal(bytes.length, artwork.byte_length);
        assert.equal(digest(bytes), artworkSha);
        archive.artworks.set(artworkSha, bytes);
        response.end(JSON.stringify({ data: { archived: true, sha256: artworkSha } })); return;
      }
      if (action === "seal" && request.method === "POST") {
        const seal = JSON.parse(await readBody(request));
        assert.equal(seal.asset_id, archive.receipt.asset_id);
        assert.equal(seal.product_id, easyContext.workId);
        assert.equal(seal.product_revision, easyContext.revision);
        assert.equal(seal.variant_id, easyContext.model.variants[0].id);
        assert.equal(archive.artworks.size, archive.manifest.artworks.length);
        const preparationId = `pdp_${randomUUID()}`;
        preparations.set(preparationId, { archive, seal });
        response.end(JSON.stringify({ data: { ...seal, preparation_id: preparationId,
          model_id: easyContext.modelId, model_version: easyContext.modelVersion } })); return;
      }
      assert.fail("Unexpected archive method");
    } catch (error) {
      unexpectedRoutes.push(`${request.method} archive: ${error.message}`);
      response.writeHead(422); response.end(JSON.stringify({ error: { message: "Invalid synthetic archive request" } })); return;
    }
  }
  if (request.url === "/v1/design-products/work_easy" && request.method === "GET") {
    response.end(JSON.stringify({ id: easyContext.workId, revision: easyContext.revision, modelId: easyContext.modelId,
      modelVersion: easyContext.modelVersion, mode: easyContext.mode, orderEligibility: { eligible: true } })); return;
  }
  if (request.method === "GET" && request.url === "/v1/models/model_auto") {
    response.end(JSON.stringify({ id: "model_auto", publishedVersion: 1,
      variants: [{ id: "source_variant_auto", salePrice: 7, saleCurrency: "CNY" }] })); return;
  }
  if (request.method === "GET" && request.url === "/v1/models/model_easy") {
    response.end(JSON.stringify({ id: easyContext.modelId, publishedVersion: easyContext.modelVersion,
      variants: [{ id: "source_easy_one", salePrice: 12, saleCurrency: "CNY" }] })); return;
  }
  const commercialPath = /^\/v1\/orders\/(pfc_auto_[12])\/items\/item_0\/commercial-snapshot$/.exec(request.url);
  if (commercialPath && request.method === "POST") {
    commercialSnapshots.set(commercialPath[1], JSON.parse(await readBody(request)));
    response.end(JSON.stringify({ data: {} })); return;
  }
  if (request.url === "/v1/orders" && request.method === "POST") {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    gatewayCalls.push({ key: request.headers["idempotency-key"], raw });
    if (rejectFirstOrder) {
      rejectFirstOrder = false;
      await firstOrderGate;
      response.writeHead(503); response.end(JSON.stringify({ error: { message: "Temporary Sandbox outage" } })); return;
    }
    if (rejectNextOrder) {
      rejectNextOrder=false;response.writeHead(503);response.end(JSON.stringify({error:{message:"Synthetic Fulfillment outage during Easy checkout"}}));return;
    }
    lastOrderBody = JSON.parse(raw);
    response.end(JSON.stringify({ data: remoteReceipt() })); return;
  }
  if (/^\/v1\/orders\/pfc_auto_[12]$/.test(request.url)) { response.end(JSON.stringify({ data: remoteReceipt() })); return; }
  if (request.url === "/v1/design-products/work_easy/customization-context?revision=4") { contextReads++; response.end(JSON.stringify(easyContext)); return; }
  if (request.url === templateAsset) { response.setHeader("content-type", "image/png"); response.end(preview); return; }
  unexpectedRoutes.push(`${request.method} ${new URL(request.url, "http://localhost").pathname}`);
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
  db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,created_at,updated_at) VALUES('owner','Smoke Owner','smoke@example.com',?,'owner',?,?)").run(hashPassword(password), now, now);
  db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,'owner',?,?)").run(createHash("sha256").update(adminToken).digest("hex"), now, now + 3600);
  db.prepare("INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,slug,status,created_at,updated_at) VALUES('prd_auto','model','full_custom','model_auto',1,'app_auto','development','Custom sample','custom-sample','published',?,?)").run(now, now);
  db.prepare("INSERT INTO store_product_variants(id,product_id,source_variant_id,title,sku,price_cents) VALUES('var_auto','prd_auto','source_variant_auto','Default','AUTO-1',2000)").run();
  db.prepare("INSERT INTO store_products(id,source_kind,customization_mode,title,slug,status,created_at,updated_at) VALUES('prd_manual','manual','standard','Manual sample','manual-sample','published',?,?)").run(now, now);
  db.prepare("INSERT INTO store_product_variants(id,product_id,title,sku,price_cents) VALUES('var_manual','prd_manual','Default','MANUAL-1',1000)").run();
  db.prepare("INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,revision,created_at,updated_at) VALUES(?,'guest',?,'prd_auto','var_auto','model_auto',1,'app_auto','development','[]',?,2,?,?)")
    .run(draftId, createHash("sha256").update(guestToken).digest("hex"), JSON.stringify({ print_areas: [{id:"front",name:"Front",widthMm:200,heightMm:200}],
      design_data: {front:{workspaceMetadata:{width:1600,height:1600},objects:[{type:"text",text:"Full Custom"}]}} }), now, now);
  db.prepare("INSERT INTO customization_previews(draft_id,revision,owner_kind,owner_id,product_id,variant_id,mime_type,bytes,created_at) VALUES(?,2,'guest',?,'prd_auto','var_auto','image/png',?,?)")
    .run(draftId, createHash("sha256").update(guestToken).digest("hex"), preview, now);
  db.close();

  child = spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", String(appPort)], {
    env: { ...process.env, PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION: "v1", PRINTINE_CREDENTIAL_PREVIOUS_KEYS: "", PRINTINE_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"), PRINTINE_DB_PATH: dbPath, PRINTINE_API_BASE_URL: `http://127.0.0.1:${gateway.address().port}` },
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
  const call = async (path, body, cookie = "", extraHeaders = {}) => {
    const response = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-printine-request": "1", ...(cookie ? { cookie } : {}), ...extraHeaders }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    return { status: response.status, timing: response.headers.get("server-timing"), data: await response.json() };
  };
  async function connect() {
    const cookie = `printine_admin_session=${adminToken}`;
    const verified = await call("/api/admin/settings/credentials/reauth", { scope: "printine", password }, cookie);
    assert.equal(verified.status, 200);
    return call("/api/admin/printine/connection", { action: "connect", apiKey: key }, cookie, {
      "x-printine-credential-authorization": verified.data.authorization,
    });
  }
  const connected = await connect();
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
  const until = async predicate => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const diagnosticDb = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const jobs = diagnosticDb.prepare("SELECT state, attempts FROM checkout_fulfillment_jobs ORDER BY updated_at DESC LIMIT 5").all();
      const requests = diagnosticDb.prepare("SELECT state, last_error IS NOT NULL AS has_error FROM printine_order_requests ORDER BY rowid DESC LIMIT 5").all();
      assert.fail(`Background fulfillment did not reach its expected state. Jobs: ${JSON.stringify(jobs)}. Requests: ${JSON.stringify(requests)}. Unexpected mock routes: ${unexpectedRoutes.join(", ")}`);
    } finally {
      diagnosticDb.close();
    }
  };
  const firstStarted = performance.now();
  const first = await call("/api/store/orders", checkout, guestCookie);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const firstElapsed = Math.round(performance.now() - firstStarted);
  assert.equal(first.data.order.fulfillmentPending, true);
  assert.match(first.timing, /prepare_designs;dur=.*save_order;dur=.*total;dur=/);
  // The upstream response remains blocked: receipt of 201 proves checkout no longer waits for it.
  await until(() => gatewayCalls.length === 1);
  const snapshot = new DatabaseSync(dbPath);
  assert.equal(snapshot.prepare("SELECT state FROM printine_order_requests WHERE order_id=?").get(first.data.order.id).state, "pending");
  releaseFirstOrder();
  await until(() => snapshot.prepare("SELECT state FROM printine_order_requests WHERE order_id=?").get(first.data.order.id).state === "failed");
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
  const replaced = await connect();
  assert.equal(replaced.status, 200, JSON.stringify(replaced.data));
  const wrongApp = await call(`/api/admin/orders/${first.data.order.id}/printine`, { action: "submit", fulfillmentOrderId: groups[0].id }, `printine_admin_session=${adminToken}`);
  assert.equal(wrongApp.status, 409);
  assert.match(wrongApp.data.error, /belongs to Printine App app_auto.*connected App is app_other/);
  assert.equal(gatewayCalls.length, 1);
  gatewayAppId = "app_auto";
  const restored = await connect();
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
  // Switching Apps intentionally unpublishes imported products; republish this isolated fixture for the later checkout assertion.
  snapshot.prepare("UPDATE store_products SET status='published' WHERE id='prd_auto'").run();
  const addressChange = await fetch(`${base}/api/admin/orders/${first.data.order.id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-printine-request": "1", cookie: `printine_admin_session=${adminToken}` }, body: JSON.stringify({ address: { ...checkout.address, address2: "", phone: "" } }) });
  assert.equal(addressChange.status, 400);
  assert.match((await addressChange.json()).error, /frozen for Printine fulfillment/);
  const second = await call("/api/store/orders", checkout, guestCookie);
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal(second.data.order.id, first.data.order.id);
  await until(() => snapshot.prepare("SELECT state FROM printine_order_requests WHERE order_id=?").get(first.data.order.id).state === "accepted");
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
  assert.equal(oversized.status, 409, JSON.stringify(oversized.data));
  assert.equal(oversized.data.code, "CHECKOUT_PREVIEW_REQUIRED");
  assert.equal(snapshot.prepare("SELECT COUNT(*) AS count FROM demo_orders").get().count, 1);
  assert.equal(gatewayCalls.length, 2);
  snapshot.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_model_id,source_app_id,source_environment,title,slug,status,created_at,updated_at)
    VALUES('prd_easy','design_product','easy_customize','work_easy',4,'model_easy','app_auto','development','Easy sample','easy-sample','published',?,?)`).run(now,now);
  snapshot.exec("INSERT INTO store_product_variants(id,product_id,title,sku,price_cents) VALUES('var_easy','prd_easy','Default','EASY-1',5000)");
  const loadedContext=await fetch(base+'/api/store/customization-context?productId=prd_easy&variantId=var_easy&modelVariantId=source_easy_one');
  assert.equal(loadedContext.status,200,await loadedContext.clone().text()); const loaded=await loadedContext.json();
  const changedDesign=structuredClone(loaded.designReference.design_data); changedDesign.front.objects[1].text="Buyer 半定制 😀";
  const easySaved=await call('/api/store/easy-customizations',{productId:'prd_easy',variantId:'var_easy',workId:'work_easy',workRevision:4,
    modelId:'model_easy',modelVersion:3,modelVariantId:'source_easy_one',viewId:'studio',designData:changedDesign},guestCookie);
  assert.equal(easySaved.status,201,JSON.stringify(easySaved.data));
  const imageUpload=await fetch(base+easySaved.data.previewUrl,{method:'POST',headers:{'content-type':'image/png','x-printine-request':'1',cookie:guestCookie},body:preview});
  assert.equal(imageUpload.status,201,await imageUpload.text());
  assert.equal(contextReads,1,'save and preview reuse the template already validated for the editor');
  const easyCart=[{productId:'prd_easy',variantId:'var_easy',quantity:4,personalizationMode:'easy_customize',designSessionId:easySaved.data.id,designReference:'1'}];
  const easyQuote=await call('/api/store/shipping/quotes',{cart:easyCart,destination:{countryCode:'US',state:'NY',postal:'10001'}},guestCookie);
  assert.equal(easyQuote.status,200,JSON.stringify(easyQuote.data));
  const easyCheckout={...checkout,cart:easyCart,quoteId:easyQuote.data.options[0].quoteId,idempotencyKey:`idem_${randomUUID()}`,accessToken:`gst_${randomUUID()}`};
  rejectNextOrder=true;
  const easyOrder=await call('/api/store/orders',easyCheckout,guestCookie);
  assert.equal(easyOrder.status,201,JSON.stringify(easyOrder.data));
  assert.equal(easyOrder.data.order.items[0].personalizationMode,'easy_customize');
  assert.equal(easyOrder.data.order.items[0].variant,'Size: ONESIZE');
  assert.equal(easyOrder.data.order.subtotal,200);
  await until(() => snapshot.prepare('SELECT state FROM printine_order_requests WHERE order_id=?').get(easyOrder.data.order.id)?.state === 'failed');
  assert.equal(snapshot.prepare('SELECT COUNT(*) AS count FROM demo_orders').get().count,2,'Easy order remains saved when Fulfillment returns 503');
  const easyResumed=await call('/api/store/orders',easyCheckout,guestCookie);
  assert.equal(easyResumed.status,201);assert.equal(easyResumed.data.order.id,easyOrder.data.order.id);
  await until(() => snapshot.prepare('SELECT state FROM printine_order_requests WHERE order_id=?').get(easyOrder.data.order.id)?.state === 'accepted');
  assert.equal(gatewayCalls[2].key,gatewayCalls[3].key);assert.equal(gatewayCalls[2].raw,gatewayCalls[3].raw);
  assert.equal(lastOrderBody.items[0].variant_id,'source_easy_one');
  const preparation = preparations.get(lastOrderBody.items[0].prepared_design_id);
  assert.ok(preparation, "Easy order references the sealed buyer design");
  assert.equal(preparation.seal.quantity, 4);
  assert.equal(preparation.seal.external_order_id, lastOrderBody.external_order_id);
  assert.equal(preparation.seal.external_item_id, lastOrderBody.items[0].external_item_id);
  assert.equal(preparation.archive.design.design_data.front.objects[1].text, "Buyer 半定制 😀");
  assert.ok([...preparation.archive.artworks.values()].some(bytes => bytes.equals(preview)));
  const frozen=snapshot.prepare('SELECT artwork_archived_at,state FROM printine_order_requests WHERE order_id=?').get(easyOrder.data.order.id);
  assert.equal(frozen.state,'accepted'); assert.ok(frozen.artwork_archived_at);
  await until(() => commercialSnapshots.has("pfc_auto_2"));
  const commercial = commercialSnapshots.get("pfc_auto_2");
  assert.deepEqual(commercial.merchant_unit_price, { amount_minor: 5000, currency: "USD" });
  assert.equal(commercial.developer_catalog_price.amount_minor, 1200);
  assert.equal(commercial.developer_catalog_price.currency, "CNY");
  assert.deepEqual(unexpectedRoutes, []);
  const adminDetail=await fetch(`${base}/admin/orders/${easyOrder.data.order.id}`,{headers:{cookie:`printine_admin_session=${adminToken}`}});
  assert.equal(adminDetail.status,200); assert.match(await adminDetail.text(),/Easy Customize/);
  snapshot.prepare("UPDATE store_products SET status='draft' WHERE id='prd_easy'").run();
  const beforeReplay=gatewayCalls.length;
  const replayEasy=await call('/api/store/orders',easyCheckout,guestCookie);
  assert.equal(replayEasy.status,201,JSON.stringify(replayEasy.data)); assert.equal(replayEasy.data.order.id,easyOrder.data.order.id);
  assert.equal(gatewayCalls.length,beforeReplay,'replay must not resubmit an accepted order');
  snapshot.close();
  console.log(`Checkout returned in ${firstElapsed} ms while the upstream order response was deliberately blocked.`);
  console.log("Automatic Sandbox order smoke passed: Full Custom/manual routing, retries, rollback, Easy checkout/admin display, exact artwork upload and retired-work replay.");
} catch (error) {
  console.error(error);
  console.error(serverLog.slice(-2000));
  process.exitCode = 1;
} finally {
  releaseFirstOrder();
  child?.kill("SIGTERM");
  if (gateway.listening) await new Promise((resolve) => gateway.close(resolve));
  rmSync(temp, { recursive: true, force: true });
}
