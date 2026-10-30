import test from 'node:test';
import {credentialGrantHeaders} from './helpers/credential-grants.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {dirname,resolve} from 'node:path';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import * as nextServer from 'next/server.js';
import ts from 'typescript';

process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');
const {NextRequest}=nextServer;
const KEY='sk_test_51abcdefghijklmnopqrstuv',WHSEC='whsec_testsigningsecret123';
const hash=value=>createHash('sha256').update(value).digest('hex');

function fixture(t) {
 const db=new DatabaseSync(':memory:');db.exec(readFileSync('db/schema.sql','utf8'));t.after(()=>db.close());
 for(const role of ['owner','staff']) {
  db.prepare('INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(role,role,role+'@test.invalid','unused',role,'active',1,1);
  db.prepare('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(hash(role),role,1,Math.floor(Date.now()/1000)+3600);
 }
 db.exec(`INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES('c1','Ada','L','ada@example.com',1,1);
  INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,customer_id,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at,payment_status,payment_provider)
  VALUES('order','PTEST0001','hash','idem','c1','ada@example.com','{}','[]',5000,600,5600,'Standard',1,'pending','stripe');
  INSERT INTO demo_order_items_metadata(order_id,metadata_json) VALUES('order','[{"title":"Tee","variant":"Black / M","quantity":2,"unitPrice":25,"previewLabel":"Manual product"}]');
  INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at) VALUES('fo','order','printine','printine','app','development','PTEST0001-P1',1);
  INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,app_id,environment,idempotency_key,payload_json,created_at,updated_at) VALUES('request','order','fo','app','development','key','{}',1,1)`);
 db.prepare("INSERT INTO customer_cart_items(id,customer_id,line_key,product_id,variant_id,quantity,created_at,updated_at) VALUES('line','c1','p:v','p','v',1,1,1)").run();
 const after=[];
 const modules=new Map();
 function load(file) {
  if(modules.has(file))return modules.get(file).exports;
  const mod=new Module(file);modules.set(file,mod);const require=createRequire(file);
  mod.require=id=>{
   if(id==='next/server')return {...nextServer,after:task=>after.push(task)};
   if(!id.startsWith('@/')&&!id.startsWith('.'))return require(id);
   const path=id.startsWith('@/')?resolve(id.slice(2)+'.ts'):resolve(dirname(file),id+'.ts');
   if(path===resolve('lib/server/db.ts'))return {getDb:()=>db,databasePath:()=>':memory:'};
   if(path===resolve('lib/server/printine-fulfillment.ts'))return {submitFulfillment:async()=>{}};
   return load(path);
  };
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
  return mod.exports;
 }
 const admin=(role,body)=>new NextRequest('https://shop.test/api/admin/settings/stripe',{method:body?'PUT':'GET',
  headers:{...(body?credentialGrantHeaders(db,role,'stripe'):{}),...(role?{cookie:'printine_admin_session='+role}:{}),'content-type':'application/json','x-printine-request':'1',origin:'https://shop.test'},...(body?{body:JSON.stringify(body)}:{})});
 return {db,after,admin,stripe:load(resolve('lib/server/stripe.ts')),settings:load(resolve('app/api/admin/settings/stripe/route.ts')),
  webhook:load(resolve('app/api/stripe/webhook/route.ts')),config:load(resolve('app/api/store/checkout/config/route.ts')),
  order:()=>db.prepare("SELECT * FROM demo_orders WHERE id='order'").get(),
  create:load(resolve('app/api/store/orders/route.ts')),
  confirm:load(resolve('app/api/store/checkout/stripe/confirm/route.ts')),
  appReturn:load(resolve('app/api/store/checkout/app-return/route.ts')),
  returns:load(resolve('lib/server/app-checkout-return.ts')),
  assetLinks:load(resolve('app/.well-known/assetlinks.json/route.ts')),
  fingerprint:load(resolve('lib/server/order-idempotency.ts')).checkoutRequestFingerprint,
  appTokens:load(resolve('lib/server/app-tokens.ts'))};
}

function mockStripe(t,handler) {
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,init={})=>{
  const call={url:String(url),method:init.method??'GET',headers:init.headers??{},body:new URLSearchParams(init.body??'')};calls.push(call);
  assert.equal(call.headers.Authorization,`Bearer ${KEY}`);
  return handler(call);
 };
 t.after(()=>{globalThis.fetch=original;});
 return calls;
}

async function configure(f,t) {
 const calls=mockStripe(t,()=>Response.json({object:'list',data:[]}));
 const response=await f.settings.PUT(f.admin('owner',{enabled:true,secretKey:KEY,webhookSecret:WHSEC}));
 assert.equal(response.status,200);assert.equal(calls.length,1,'saving a new key verifies it with Stripe');
}

const session=(extra={})=>({id:'cs_test_session0001',object:'checkout.session',url:'https://checkout.stripe.com/c/pay/cs_test_session0001',status:'complete',payment_status:'paid',
 amount_total:5600,currency:'usd',client_reference_id:'order',metadata:{order_id:'order',order_no:'PTEST0001'},payment_intent:'pi_test_1',livemode:false,...extra});

function signed(f,event,{secret=WHSEC,timestamp=Math.floor(Date.now()/1000)}={}) {
 const body=JSON.stringify(event);
 const signature=createHmac('sha256',secret).update(`${timestamp}.${body}`).digest('hex');
 return f.webhook.POST(new NextRequest('https://shop.test/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':`t=${timestamp},v1=${signature}`},body}));
}

test('settings accept only sandbox keys, encrypt them, and gate checkout',async t=>{
 const f=fixture(t);
 assert.deepEqual(await f.config.GET().json(),{stripe:false});
 assert.equal((await f.settings.PUT(f.admin('staff',{enabled:false,secretKey:KEY}))).status,403);
 const live=await f.settings.PUT(f.admin('owner',{enabled:false,secretKey:'sk_live_51abcdefghijklmnopqrstuv'}));
 assert.equal(live.status,400);assert.match((await live.json()).error,/Live keys are not allowed/);
 assert.equal((await f.settings.PUT(f.admin('owner',{enabled:false,webhookSecret:'not-a-secret'}))).status,400);
 assert.equal((await f.settings.PUT(f.admin('owner',{enabled:true,secretKey:KEY}))).status,400,'enabling needs the webhook secret too');
 await configure(f,t);
 const stored=f.db.prepare("SELECT secrets_encrypted FROM integration_settings WHERE provider='stripe'").get().secrets_encrypted;
 assert.equal(stored.includes(KEY)||stored.includes(WHSEC),false);
 const status=await f.settings.GET(f.admin('staff')).json();
 assert.equal(status.secretKeyHint,'••••stuv');assert.equal(status.webhookUrl,'https://shop.test/api/stripe/webhook');
 assert.deepEqual(await f.config.GET().json(),{stripe:true});
});

test('a rejected key is not saved',async t=>{
 const f=fixture(t);
 mockStripe(t,()=>Response.json({error:{message:'Invalid API Key provided'}},{status:401}));
 const response=await f.settings.PUT(f.admin('owner',{enabled:false,secretKey:KEY}));
 assert.equal(response.status,400);assert.match((await response.json()).error,/rejected/);
 assert.equal(f.db.prepare("SELECT 1 FROM integration_settings WHERE provider='stripe'").get(),undefined);
});

test('checkout sessions charge the frozen order total and are reused while open',async t=>{
 const f=fixture(t);await configure(f,t);
 const calls=mockStripe(t,call=>call.method==='POST'?Response.json(session({status:'open',payment_status:'unpaid'})):Response.json(session({status:'open',payment_status:'unpaid'})));
 const created=await f.stripe.createCheckoutSession('order','https://shop.test');
 assert.equal(created.id,'cs_test_session0001');
 const post=calls[0];
 assert.equal(post.url,'https://api.stripe.com/v1/checkout/sessions');
 assert.equal(post.body.get('line_items[0][price_data][unit_amount]'),'2500');
 assert.equal(post.body.get('line_items[0][quantity]'),'2');
 assert.equal(post.body.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'),'600');
 assert.equal(post.body.get('metadata[order_id]'),'order');
 assert.equal(post.body.get('success_url'),'https://shop.test/checkout/complete?session_id={CHECKOUT_SESSION_ID}');
 assert.ok(post.headers['Idempotency-Key']);
 assert.equal(f.order().stripe_session_id,'cs_test_session0001');
 await f.stripe.createCheckoutSession('order','https://shop.test');
 assert.equal(calls.filter(call=>call.method==='POST').length,1,'an open session is reused instead of creating another payment');
});

test('signed completion marks the order paid once, queues fulfillment, and clears the bag',async t=>{
 const f=fixture(t);await configure(f,t);
 const event={id:'evt_1',type:'checkout.session.completed',livemode:false,data:{object:session()}};
 assert.equal((await signed(f,event)).status,200);
 const order=f.order();
 assert.equal(order.payment_status,'paid');assert.equal(order.stripe_payment_intent_id,'pi_test_1');assert.ok(order.paid_at);
 assert.equal(f.db.prepare("SELECT state FROM checkout_fulfillment_jobs WHERE request_id='request'").get().state,'pending');
 assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM customer_cart_items WHERE customer_id='c1'").get().n,0);
 assert.equal(f.after.length,1);
 assert.equal((await signed(f,event)).status,200);
 assert.equal(f.after.length,1,'redelivery does not dispatch fulfillment again');
});

test('webhooks reject bad signatures, stale timestamps, live events and wrong amounts',async t=>{
 const f=fixture(t);await configure(f,t);
 const event={id:'evt_2',type:'checkout.session.completed',livemode:false,data:{object:session()}};
 assert.equal((await signed(f,event,{secret:'whsec_attacker_secret_00'})).status,400);
 assert.equal((await signed(f,event,{timestamp:Math.floor(Date.now()/1000)-600})).status,400);
 assert.equal((await signed(f,{...event,livemode:true})).status,400);
 const unsigned=await f.webhook.POST(new NextRequest('https://shop.test/api/stripe/webhook',{method:'POST',body:JSON.stringify(event)}));
 assert.equal(unsigned.status,400);
 assert.equal((await signed(f,{...event,data:{object:session({amount_total:100})}})).status,200,'an unfixable mismatch is acknowledged');
 assert.equal(f.order().payment_status,'pending');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM checkout_fulfillment_jobs').get().n,0);
});

test('only the current session can expire an order, and a late payment still wins',async t=>{
 const f=fixture(t);await configure(f,t);
 f.db.exec("UPDATE demo_orders SET stripe_session_id='cs_test_session0002' WHERE id='order'");
 const expired=id=>({id:'evt_exp',type:'checkout.session.expired',livemode:false,data:{object:session({id,status:'expired',payment_status:'unpaid'})}});
 await signed(f,expired('cs_test_session0001'));
 assert.equal(f.order().payment_status,'pending','an older abandoned session does not expire the order');
 await signed(f,expired('cs_test_session0002'));
 assert.equal(f.order().payment_status,'expired');
 await signed(f,{id:'evt_late',type:'checkout.session.completed',livemode:false,data:{object:session({id:'cs_test_session0002'})}});
 assert.equal(f.order().payment_status,'paid');
});

const returnState='00000000-0000-4000-8000-000000000001';
const guestToken='gst_00000000-0000-4000-8000-000000000002';
const storePost=(path,body,headers={})=>new NextRequest(`https://shop.test${path}`,{method:'POST',headers:{'content-type':'application/json','x-printine-request':'1',...headers},body:JSON.stringify(body)});

test('App checkout returns session identity and fixed URLs, preserving accepted retries',async t=>{
 const f=fixture(t);await configure(f,t);
 const body={cart:[],quoteId:'shipq_frozen',email:'ada@example.com',address:{},
  idempotencyKey:'idem_00000000-0000-4000-8000-000000000003',accessToken:guestToken,
  paymentReturn:{version:1,state:returnState}};
 f.db.prepare('UPDATE demo_orders SET idempotency_key=?,access_token_hash=?,request_fingerprint=? WHERE id=?').run(body.idempotencyKey,hash(guestToken),f.fingerprint(body),'order');
 const nativeSession=session({status:'open',payment_status:'unpaid',metadata:{order_id:'order',order_no:'PTEST0001',app_return_version:'1',app_return_state:returnState}});
 const calls=mockStripe(t,()=>Response.json(nativeSession));
 const first=await f.create.POST(storePost('/api/store/orders',body));
 assert.equal(first.status,201);const result=await first.json();
 assert.equal(result.checkoutSessionId,'cs_test_session0001');assert.equal(result.checkoutReturnState,returnState);
 const post=calls.find(call=>call.method==='POST');
 assert.equal(post.body.get('success_url'),`https://shop.test/api/store/checkout/app-return?order=PTEST0001&state=${returnState}&result=success&session_id={CHECKOUT_SESSION_ID}`);
 assert.equal(post.body.get('cancel_url'),`https://shop.test/api/store/checkout/app-return?order=PTEST0001&state=${returnState}&result=cancel`);
 assert.equal(post.body.get('metadata[app_return_state]'),returnState);
 const second=await f.create.POST(storePost('/api/store/orders',{...body,paymentReturn:{version:1,state:'00000000-0000-4000-8000-000000000004'}}));
 assert.equal(second.status,201);assert.equal((await second.json()).checkoutReturnState,returnState);
 assert.equal(calls.filter(call=>call.method==='POST').length,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM demo_orders').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM customer_cart_items').get().n,1);
});

test('arbitrary redirect destinations and malformed App states are rejected before checkout',async t=>{
 const f=fixture(t);
 for(const paymentReturn of [{version:1,state:returnState,url:'https://attacker.test'}, {version:2,state:returnState}, {version:1,state:'unsafe'},null]){
  const response=await f.create.POST(storePost('/api/store/orders',{paymentReturn}));assert.equal(response.status,400);
 }
 assert.equal(f.order().payment_status,'pending');
});

test('App handoff only opens the fixed scheme and never confirms or clears another browser bag',async t=>{
 const f=fixture(t);
 const good=`https://shop.test/api/store/checkout/app-return?result=success&state=${returnState}&order=PTEST0001&session_id=cs_test_session0001`;
 const response=f.appReturn.GET(new NextRequest(good));
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 const html=await response.text();
 assert.match(html,/com\.printine\.index:\/\/checkout\/success/);assert.match(html,/Open Printine/);
 assert.doesNotMatch(html,/access_token|gst_|checkout\/complete|stripe\/confirm/);
 assert.equal(f.order().payment_status,'pending');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM customer_cart_items').get().n,1);
 for(const bad of [good+'&state='+returnState,good.replace('result=success','result=bad'),good.replace(returnState,'javascript:bad'),good+'&url=https://attacker.test',good.replace('cs_test_session0001','cs_live_session0001')]) {
  assert.equal(f.appReturn.GET(new NextRequest(bad)).status,400);
 }
 const cancelled=f.appReturn.GET(new NextRequest(`https://shop.test/api/store/checkout/app-return?result=cancel&state=${returnState}&order=PTEST0001`));
 assert.match(await cancelled.text(),/checkout\/cancel/);
});

test('App confirmation checks guest ownership and the Stripe order before settlement',async t=>{
 const f=fixture(t);await configure(f,t);
 f.db.prepare('UPDATE demo_orders SET access_token_hash=? WHERE id=?').run(hash(guestToken),'order');
 let latest=session();const calls=mockStripe(t,()=>Response.json(latest));
 const request=(accessToken,orderNo='PTEST0001')=>storePost('/api/store/checkout/stripe/confirm',{sessionId:'cs_test_session0001',orderNo,accessToken});
 assert.equal((await f.confirm.POST(request('gst_00000000-0000-4000-8000-000000000009'))).status,404);
 assert.equal(calls.length,0);
 latest=session({metadata:{order_id:'another-order'}});
 assert.equal((await f.confirm.POST(request(guestToken))).status,404);assert.equal(f.order().payment_status,'pending');
 latest=session();
 const confirmed=await f.confirm.POST(request(guestToken));
 assert.equal(confirmed.status,200);assert.equal((await confirmed.json()).paymentStatus,'paid');
 assert.equal(f.order().payment_status,'paid');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM customer_cart_items').get().n,0);
 assert.equal((await f.confirm.POST(request(guestToken))).status,200);
 assert.equal(f.after.length,1);
});

test('native account confirmation accepts the existing Bearer and rejects another customer',async t=>{
 const f=fixture(t);await configure(f,t);
 f.db.exec("INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES('c2','Other','Buyer','other@example.com',1,1)");
 const other=f.appTokens.createAppSession('c2');
 const pair=f.appTokens.createAppSession('c1');
 const calls=mockStripe(t,()=>Response.json(session()));
 const rejected=await f.confirm.POST(storePost('/api/store/checkout/stripe/confirm',{
  sessionId:'cs_test_session0001',orderNo:'PTEST0001'}, {authorization:`Bearer ${other.accessToken}`}));
 assert.equal(rejected.status,404);assert.equal(calls.length,0);
 const response=await f.confirm.POST(storePost('/api/store/checkout/stripe/confirm',{
  sessionId:'cs_test_session0001',orderNo:'PTEST0001'}, {authorization:`Bearer ${pair.accessToken}`}));
 assert.equal(response.status,200);assert.equal((await response.json()).paymentStatus,'paid');
});

test('Android App Links publish the package and current test-build signing fingerprint',async t=>{
 const response=fixture(t).assetLinks.GET();
 assert.equal(response.headers.get('content-type'),'application/json');
 const links=await response.json();
 assert.equal(links[0].target.package_name,'com.printine.index');
 assert.ok(links[0].relation.includes('delegate_permission/common.handle_all_urls'));
 assert.match(links[0].target.sha256_cert_fingerprints[0],/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/);
});
