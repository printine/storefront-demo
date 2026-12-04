import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { createHash, scryptSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server.js";
import ts from "typescript";
export const password = "Fixture password for payment 2FA!";
const salt = "1234567890abcdef1234567890abcdef";
const passwordHash = `scrypt:${salt}:${scryptSync(password, Buffer.from(salt,"hex"),64).toString("hex")}`;
export const orderId = "ord_11111111-1111-4111-8111-111111111111", groupId = "fo_22222222-2222-4222-8222-222222222222";
export const owner = { id:"owner", name:"Fixture owner", email:"owner@test.invalid", role:"owner", status:"active", created_at:1, last_login_at:null };
export const session = "fixture-owner-session-token", secondSession = "fixture-second-owner-session-token";
const digest = value => createHash("sha256").update(value).digest("hex");
export function securityFixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql","utf8")); t.after(()=>db.close());
  const key = process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY; process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY = "f".repeat(64);
  t.after(()=>{ if(key===undefined) delete process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY; else process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY=key; });
  let clock = Date.parse("2026-12-03T12:03:00Z"); t.mock.method(Date,"now",()=>clock);
  for (const role of ["owner","admin","staff"]) db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,'active',1,1)").run(role,role,`${role}@test.invalid`,passwordHash,role);
  for (const [token,id] of [[session,"owner"],[secondSession,"owner"],["fixture-admin-session-token","admin"],["fixture-staff-session-token","staff"]]) db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,1,?)").run(digest(token),id,clock/1000+86400);
  db.prepare("INSERT INTO printine_connection(id,encrypted_key,key_suffix,app_id,workspace_id,environment,scopes_json,verified_at) VALUES(1,'fixture','test','app','workspace','development','[\"orders:read\",\"orders:write\"]',1)").run();
  db.prepare("INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES(?,'PTEST','hash','key','example@example.test','{}','[]',2000,0,2000,'Standard',1)").run(orderId);
  db.prepare("INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at) VALUES(?,?,'pod','printine','app','development','PTEST-P1',1)").run(groupId,orderId);
  db.prepare("INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,external_order_id,app_id,environment,idempotency_key,payload_json,printine_order_id,created_at,updated_at) VALUES('request',?,?,'PTEST-P1','app','development','create-key','{}','remote',1,1)").run(orderId,groupId);
  const funding={simulation:true,mode:"manual",status:"awaiting_payment",review_required:false,currency:"USD",required_minor:1300,reserved_minor:0,captured_minor:0,refunded_minor:0,version:3};
  const quote={quote_id:"quote",quote_version:3,currency:"USD",amount_minor:1300,items:[{item_id:"item",quantity:2,unit_amount_minor:500}],shipping_minor:200,other_minor:100};
  const state={calls:[],saved:[],failure:null,handler:null,quoteResponse:null};
  const cache=new Map();
  function load(file) {
    file=resolve(file); if(cache.has(file))return cache.get(file).exports;
    const mod=new Module(file);cache.set(file,mod);const req=createRequire(file);
    mod.require=id=>{
      if(!id.startsWith(".")&&!id.startsWith("@/"))return req(id);
      const path=id.startsWith("@/")?resolve(id.slice(2)+".ts"):resolve(dirname(file),id+".ts");
      if(path===resolve("lib/server/db.ts"))return {getDb:()=>db,databasePath:()=>{throw Error("Fixture must not create a credential key file");}};
      if(path===resolve("lib/server/printine-fulfillment.ts"))return {reconcileFulfillmentPayment:(order,group,data)=>state.saved.push({order,group,data})};
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);return mod.exports;
  }
  const printine=load("lib/server/printine.ts");
  printine.verifySavedConnection=async()=>printine.connectionStatus();
  printine.printineRequest=async(path,init)=>{
    if(path.endsWith("payment-quote"))return Response.json({data:state.quoteResponse??{order_id:"remote",order_version:4,funding,quote,can_pay:true}});
    const payload=JSON.parse(init.body);state.calls.push({path,init,payload});
    if(state.handler)return state.handler(payload);
    if(state.failure)throw state.failure;
    const remote = db.prepare("SELECT printine_order_id id FROM printine_order_requests").get().id;
    return Response.json({data:{id:remote,funding:{...funding,currency:payload.currency,required_minor:payload.amount_minor,status:"captured",captured_minor:payload.amount_minor},payment_receipt:{id:"receipt",order_id:remote,request_key:payload.request_key,quote_id:payload.quote_id,quote_version:payload.quote_version??payload.expected_version,currency:payload.currency,amount_minor:payload.amount_minor,simulation:true}}});
  };
  const security=load("lib/server/payment-security.ts"),totp=load("lib/server/totp.ts"),payments=load("lib/server/printine-payments.ts");
  const advance=(seconds=30)=>{clock+=seconds*1000;};
  const code=secret=>totp.totpCode(secret,clock);
  const enroll=async()=>{const setup=await security.startAuthenticatorEnrollment(owner,session,password);const confirmed=security.confirmAuthenticatorEnrollment(owner,session,code(setup.secret));return {...setup,...confirmed};};
  const protect=async()=>{const setup=await enroll();advance();security.setPaymentProtection(owner,session,password,code(setup.secret),true,0);advance();return setup;};
  const request=(path,body,token=session,headers={})=>new NextRequest(`https://shop.test/api/admin/${path}`,{method:body===undefined?"GET":"POST",headers:{cookie:`printine_admin_session=${token}`,"content-type":"application/json","x-printine-request":"1",origin:"https://shop.test",...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {db,state,security,payments,printine,totp,load,advance,code,enroll,protect,request};
}
