// Isolated workerd SQLite DO; synthetic confirmed orders only, no live requests.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const require = createRequire(import.meta.url), wranglerRequire = createRequire(require.resolve("wrangler/package.json"));
const { build } = wranglerRequire("esbuild"), { Miniflare, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const root = new URL("../", import.meta.url).pathname;
const digest = value => {
  const hash = createHash("sha256");
  const visit = node => {
    if (Array.isArray(node)) { hash.update("["); node.forEach((child, index) => { if (index) hash.update(","); visit(child); }); hash.update("]"); }
    else if (node && typeof node === "object") { hash.update("{"); Object.keys(node).sort().forEach((key, index) => { if (index) hash.update(","); hash.update(JSON.stringify(key)+":"); visit(node[key]); }); hash.update("}"); }
    else hash.update(JSON.stringify(node));
  }; visit(value); return hash.digest("hex");
};
const references = [0, 1].map(line => ({ schemaVersion: 1, modelId: "synthetic-model", modelVersion: 2,
  variantId: String(35 + line), sourceVariantId: "variant-" + line, print_areas: [{ id: "face" }],
  design_data: { face: { objects: [{ type: "group", objects: Array.from({ length: 10000 }, (_, n) => ({ type: "path", fill: "#26b600", left: n / 17,
    path: Array.from({ length: 36 }, (_, index) => ["C", n / 19, index, 3.141592653589793, 12.123456789, 21, 37]) })) }] } } }));
const expected = references.map(value => ({ digest: digest(value), byteLength: Buffer.byteLength(JSON.stringify(value)) }));
assert.ok(expected.every(value => value.byteLength > 20 * 1024 * 1024 && value.byteLength < 32 * 1024 * 1024));
const raw = Buffer.from(JSON.stringify(references.map((designReference,index) => ({ title: "Synthetic item", quantity: 1, unitPrice: 71,
  designSnapshot: { appId: "qa-app", environment: "development", modelId: "synthetic-model", modelVersion: 2,
    sourceVariantId: "variant-"+index, sku: "SKU-"+index, revision: 1, designReference } }))));
const hash = createHash("sha256").update(raw).digest("hex");
const script = `import {DurableObject} from "cloudflare:workers";
import {DurableDatabase} from "./cloudflare/durable-database.ts";
import {frozenOrderDesignDocument} from "./lib/server/frozen-order-documents.ts";
import {prepareDesignDocuments} from "./lib/server/order-design-documents.ts";
import {stageFulfillment} from "./lib/server/printine-fulfillment.ts";
export class OrderStore extends DurableObject {
 constructor(ctx,env) { super(ctx,env); this.db=new DurableDatabase(ctx.storage); this.db.exec(${JSON.stringify(readFileSync(new URL("../db/schema.sql",import.meta.url),"utf8"))}); }
 async fetch(request) {
  globalThis.__orderSmokeDatabase=this.db;
  const url=new URL(request.url);
  if(url.pathname==="/chunk") { this.ctx.storage.sql.exec("INSERT INTO _printine_blob_chunks VALUES(?,?,?)",url.searchParams.get("hash"),Number(url.searchParams.get("part")),await request.arrayBuffer()); return new Response("ok"); }
  if(url.pathname==="/init") {
    const data=await request.json();
    this.ctx.storage.sql.exec("INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES('order','QA','access','checkout','qa@example.test',?, ?,14200,0,14200,'Standard',1)",JSON.stringify({firstName:'Test',lastName:'Customer',country:'US',address1:'Test street',city:'Test city',postal:'12345'}),"PRINTINE_BLOB_V1:"+data.hash+":"+data.byteLength);
    this.db.prepare("INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at) VALUES('group','order','qa','printine','qa-app','development','QA-P1',1)").run();
    for(let index=0;index<data.digests.length;index++) {
      this.db.prepare("INSERT INTO demo_order_item_artwork_manifests VALUES('order',?,?)").run(index,JSON.stringify({design_sha256:data.digests[index]}));
      this.db.prepare("INSERT INTO demo_fulfillment_order_lines VALUES('group',?,1)").run(index);
      this.db.prepare("INSERT INTO demo_order_item_previews VALUES('order',?,'image/png',?)").run(index,new Uint8Array([137,80,78,71,13,10,26,10]));
    } return new Response("ok");
  }
  const upload=async(path,init)=> { const response=await fetch("http://verifier.test"+path,init); if(!response.ok)throw Error("Verifier rejected the design"); return response; };
  const staged=stageFulfillment('order','group');
  const before=staged.payload_json;
  const prepared=await prepareDesignDocuments(JSON.parse(before),item=>frozenOrderDesignDocument('order',Number(item.external_item_id),'qa-app','development'),upload,
    partial=>this.db.prepare("UPDATE printine_order_requests SET payload_json=? WHERE id=?").run(JSON.stringify(partial),staged.id));
  return Response.json({items:prepared.items.length,compact_bytes:JSON.stringify(prepared).length});
 }
}
export default {fetch(request,env){return env.ORDERS.getByName('qa').fetch(request)}};`;
const bundle = await build({ stdin: { contents: script, resolveDir: root, sourcefile: "order-documents-smoke.ts" },
  bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", external: ["cloudflare:*", "node:*"], logLevel: "silent",
  plugins: [{ name: "isolated-database", setup(build) {
    build.onLoad({ filter: /lib\/server\/db\.ts$/ }, () => ({ contents: "export const getDb=()=>globalThis.__orderSmokeDatabase; export const allocateFulfillmentOrders=()=>{throw Error('Unexpected allocation')}", loader: "js" }));
    build.onLoad({ filter: /lib\/server\/printine\.ts$/ }, () => ({ contents: "export class PrintineApiError extends Error {constructor(message,status){super(message);this.status=status}}; export const connectionStatus=()=>null,printineRequest=()=>{throw Error('Unexpected live request')},verifySavedConnection=()=>null,protectCredential=()=>null,revealCredential=()=>null", loader: "js" }));
    build.onLoad({ filter: /lib\/server\/webhook-logs\.ts$/ }, () => ({ contents: "export const MAX_WEBHOOK_BYTES=0,recordWebhookLog=()=>null,webhookLogContext=()=>null", loader: "js" }));
    build.onLoad({ filter: /lib\/server\/printine-change-events\.ts$/ }, () => ({ contents: "export const listPrintineChangeEvents=()=>[],recordPrintineChange=()=>null,recordPrintineChangeWebhook=()=>null", loader: "js" }));
  } }],
});
let uploads = 0;
const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "isolated-order-documents", modules: true,
  script: bundle.outputFiles[0].text, compatibilityDate: "2026-10-09", compatibilityFlags: ["nodejs_compat"],
  durableObjects: { ORDERS: { className: "OrderStore", useSQLite: true } },
  outboundService: async request => {
    const text = gunzipSync(Buffer.from(await request.arrayBuffer())).toString(), value = JSON.parse(text), sha = digest(value);
    const index = references.findIndex(reference => reference.variantId === value.variantId);
    assert.ok(index >= 0); assert.equal(sha, expected[index].digest); assert.deepEqual(value, references[index]);
    assert.equal(new URL(request.url).pathname, "/v1/orders/design-assets/"+sha); uploads++;
    return Response.json({ data: { schema_version: 1, asset_id: "fda_11111111-1111-4111-8111-111111111111", design_sha256: sha,
      byte_length: Buffer.byteLength(text), file_sha256: createHash("sha256").update(text).digest("hex") } });
  },
}] }));
try {
  for (let offset=0,part=0; offset<raw.length;offset+=131072,part++) {
    const response=await mf.dispatchFetch("http://store.test/chunk?hash="+hash+"&part="+part,{method:"PUT",body:raw.subarray(offset,offset+131072)});
    assert.equal(response.status,200,await response.text());
  }
  assert.equal((await mf.dispatchFetch("http://store.test/init",{method:"POST",body:JSON.stringify({hash,byteLength:raw.length,digests:expected.map(value=>value.digest)})})).status,200);
  const started=performance.now();
  const response=await mf.dispatchFetch("http://store.test/submit");
  assert.equal(response.status,200,await response.clone().text());
  const receipt=await response.json(); assert.equal(receipt.items,2); assert.ok(receipt.compact_bytes<2000); assert.equal(uploads,2);
  const retry=await mf.dispatchFetch("http://store.test/submit"); assert.equal(retry.status,200,await retry.text()); assert.equal(uploads,2);
  console.log(JSON.stringify({passed:true,runtime:"workerd SQLite Durable Object",frozen_order_bytes:raw.length,
    line_bytes:expected.map(value=>value.byteLength),documents_uploaded:uploads,compact_order_bytes:receipt.compact_bytes,
    submit_and_retry_ms:Math.round(performance.now()-started),vectors_and_precision_preserved:true}));
} finally { await mf.dispose(); }
