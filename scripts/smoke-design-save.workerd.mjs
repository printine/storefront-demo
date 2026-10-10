// Ephemeral local workerd / SQLite DO. Prints measurements only, never design data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
const require = createRequire(import.meta.url), wranglerRequire = createRequire(require.resolve("wrangler/package.json"));
const { build } = wranglerRequire("esbuild"), { Miniflare, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const flag = process.argv.indexOf("--private-fixture");
const input = flag >= 0 ? JSON.parse(readFileSync(process.argv[flag + 1], "utf8")) : {
  baseRevision: 1, variantId: "qa-36", designData: { front: { objects: [{ type: "group", scaleX: .123456789, objects:
    Array.from({ length: 15709 }, (_, i) => ({ type: "path", path: Array.from({ length: 24 }, (_, n) => ["C", i / 17, n, 3.1415926535, 12, 21, 37]), fill: "#26b600" })) }] } },
};
const root = new URL("../", import.meta.url).pathname;
const script = `import { DurableObject } from "cloudflare:workers";
import { createHash } from "node:crypto";
import { readDesignRequest } from "./lib/server/design-request.ts";
import { DurableDatabase } from "./cloudflare/durable-database.ts";
const hash = value => createHash("sha256").update(value).digest("hex");
const count = value => Array.isArray(value) ? value.reduce((n,v)=>n+count(v),0) : value && typeof value === "object" ? (String(value.type).toLowerCase()==="path"?1:0)+count(value.objects)+count(value.backgroundImage) : 0;
export class DesignStore extends DurableObject {
 constructor(ctx,env) { super(ctx,env); this.db=new DurableDatabase(ctx.storage); this.db.exec("CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY,reference TEXT NOT NULL)"); }
 async fetch(request) {
  if(request.method==="PUT") {
   const data=await readDesignRequest(request);
   const old=this.db.prepare("SELECT reference FROM drafts WHERE id='qa'").get();
   if(old) { const previous=JSON.parse(old.reference); if(previous.variantId!==data.variantId) return new Response("wrong variant",{status:409}); }
   const snapshot={schemaVersion:1,variantId:data.variantId,design_data:data.designData,background_customized:data.backgroundCustomized};
   const encoded=JSON.stringify(snapshot); this.db.prepare("INSERT INTO drafts VALUES('qa',?) ON CONFLICT(id) DO UPDATE SET reference=excluded.reference").run(encoded);
   return Response.json({sha256:hash(encoded),byte_length:Buffer.byteLength(encoded),paths:Object.values(data.designData).reduce((n,v)=>n+count(v),0)});
  }
  const row=this.db.prepare("SELECT reference FROM drafts WHERE id='qa'").get();
  const document=JSON.parse(row.reference);
  return Response.json({sha256:hash(row.reference),byte_length:Buffer.byteLength(row.reference),paths:Object.values(document.design_data).reduce((n,v)=>n+count(v),0)});
 }
}
export default {fetch(request,env) {return env.DESIGNS.getByName('qa').fetch(request)}};`;
const bundle = await build({ stdin: { contents: script, resolveDir: root, sourcefile: "design-save-smoke.ts" }, bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", external: ["cloudflare:*", "node:*"], logLevel: "silent" });
const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "isolated-storefront-save", modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-10-09", compatibilityFlags: ["nodejs_compat"], durableObjects: { DESIGNS: { className: "DesignStore", useSQLite: true } } }] }));
try {
 const raw=Buffer.from(JSON.stringify(input)), compressed=gzipSync(raw);
 const expected=JSON.stringify({schemaVersion:1,variantId:input.variantId,design_data:input.designData,background_customized:input.backgroundCustomized});
 const expectedHash=createHash("sha256").update(expected).digest("hex");
 const started=performance.now();
 for(let n=0;n<2;n++) {
  const response=await mf.dispatchFetch("http://storefront.test/design",{method:"PUT",headers:{"content-type":"application/json","content-encoding":"gzip"},body:compressed});
  assert.equal(response.status,200,await response.clone().text());
  const receipt=await response.json(); assert.equal(receipt.sha256,expectedHash); assert.equal(receipt.byte_length,Buffer.byteLength(expected)); assert.equal(receipt.paths,15709);
 }
 const stored=await(await mf.dispatchFetch("http://storefront.test/design")).json(); assert.equal(stored.sha256,expectedHash); assert.equal(stored.paths,15709);
 console.log(JSON.stringify({passed:true,runtime:"actual workerd SQLite Durable Object",decoded_bytes:raw.length,wire_bytes:compressed.length,paths_preserved:stored.paths,save_resave_read_ms:Math.round(performance.now()-started),private_fixture:flag>=0}));
} finally { await mf.dispose(); }
