import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { NextRequest } from 'next/server.js';
import ts from 'typescript';

const origin = 'https://shop.example.invalid', password = 'a-private-test-password';
const hash = value => createHash('sha256').update(value).digest('hex');
function fixture(t, durable = false) {
  const native = new DatabaseSync(':memory:'); t.after(() => native.close());
  native.exec(readFileSync('db/schema.sql', 'utf8'));
  const cache = new Map(); let db = native;
  function load(file) {
    file = resolve(file); if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file), req = createRequire(file); cache.set(file, mod);
    mod.require = id => {
      if (!id.startsWith('.') && !id.startsWith('@/')) return req(id);
      const path = id.startsWith('@/') ? resolve(id.slice(2) + '.ts') : resolve(dirname(file), id + '.ts');
      if (path === resolve('lib/server/db.ts')) return { getDb: () => db };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, file); return mod.exports;
  }
  if (durable) {
    const { DurableDatabase } = load('cloudflare/durable-database.ts'); let sequence = 0;
    db = new DurableDatabase({ sql: { exec(query, ...values) {
      const rows = native.prepare(query).all(...values.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v))
        .map(row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v])));
      return { toArray: () => rows, [Symbol.iterator]: function* () { yield* rows; } };
    } }, transactionSync(work) {
      const key = 'tx_' + (++sequence); native.exec('SAVEPOINT ' + key);
      try { const answer = work(); native.exec('RELEASE ' + key); return answer; }
      catch (error) { native.exec('ROLLBACK TO ' + key + '; RELEASE ' + key); throw error; }
    } }).asNodeDatabase();
  }
  const passwords = load('lib/server/password.ts');
  for (const id of ['alice', 'bob']) db.prepare(`INSERT INTO customers
    (id,first_name,last_name,email,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,1,1)`)
    .run(id, id, 'Buyer', id + '@example.invalid', passwords.hashPassword(password));
  const auth = load('lib/server/auth.ts'), tokens = load('lib/server/app-tokens.ts');
  const route = load('app/api/store/account/delete/route.ts');
  const body = { confirmation: 'DELETE', email: 'alice@example.invalid', currentPassword: password };
  const app = tokens.createAppSession('alice'), other = tokens.createAppSession('bob');
  const browser = auth.createCustomerSession('alice');
  const headers = { authorization: 'Bearer ' + app.accessToken };
  const request = (data = body, extra = {}, method = 'POST') => new NextRequest(origin + '/api/store/account/delete', {
    method, headers: { 'content-type': 'application/json', 'x-printine-request': '1', ...headers, ...extra },
    ...(method === 'GET' ? {} : { body: JSON.stringify(data) }),
  });
  const remove = (data = body, extra = {}) => route.POST(request(data, extra));
  return { native, db, load, auth, tokens, route, body, app, other, browser, request, remove };
}

function seedPrivate(f) {
  const { db } = f;
  db.prepare("INSERT INTO store_products(id,source_kind,customization_mode,title,slug,created_at,updated_at) VALUES('product','manual','standard','Product','product',1,1)").run();
  db.prepare("INSERT INTO store_product_variants(id,product_id,title,sku) VALUES('variant','product','Default','sku')").run();
  for (const [owner, kind] of [['alice','customer'],['bob','customer'],['alice','guest']]) {
    const id = kind + '-' + owner;
    db.prepare(`INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,created_at,updated_at)
      VALUES(?,?,?,'product','variant','model',1,'app','sandbox','[]',1,1)`).run(id, kind, owner);
    db.prepare(`INSERT INTO customization_previews VALUES(?,2,?,?,'product','variant','image/png',?,1)`).run(id,kind,owner,Buffer.from(id));
    db.prepare(`INSERT INTO customization_preview_views VALUES(?,2,'front',?,?,'image/png',?,1)`).run(id,kind,owner,Buffer.from(id));
    db.prepare(`INSERT INTO customization_preview_view_versions VALUES(?,2,'front','v1',?,?,'image/png',?,1)`).run(id,kind,owner,Buffer.from(id));
    db.prepare(`INSERT INTO customization_order_previews VALUES(?,2,'sha','image/png',?,1)`).run(id,Buffer.from(id));
    db.prepare(`INSERT INTO easy_customization_snapshots(id,owner_kind,owner_id,product_id,variant_id,work_id,work_revision,model_id,model_version,app_id,environment,design_digest,design_reference_json,view_id,created_at)
      VALUES(?,?,?,'product','variant','work',1,'model',1,'app','sandbox','sha','{}','front',1)`).run(id,kind,owner);
    db.prepare(`INSERT INTO easy_cart_order_previews VALUES(?,1,'sha','image/png',?,1)`).run(id,Buffer.from(id));
    db.prepare(`INSERT INTO customization_images VALUES(?,?,?,'image/png','image.png',?,1)`).run(id,kind,owner,Buffer.from(id));
    db.prepare(`INSERT INTO customization_clipart_imports VALUES(?,'https://assets.example.invalid/image.png')`).run(id);
  }
  db.prepare("INSERT INTO customization_images VALUES('unshared','customer','alice','image/png','private.png',?,1)").run(Buffer.from('unshared-private-original'));
  db.prepare(`INSERT INTO customer_addresses VALUES('address','alice','A','B','','US','1 Main','','City','','10001',1,1,1)`).run();
  db.prepare(`INSERT INTO customer_cart_items(id,customer_id,line_key,product_id,variant_id,quantity,created_at,updated_at)
    VALUES('cart','alice','line','product','variant',1,1,1)`).run();
  db.prepare(`INSERT INTO customer_cart_mutations VALUES('alice','mutation',1)`).run();
  db.prepare(`INSERT INTO customer_identities VALUES('google','google-id','alice','alice@example.invalid',1,1)`).run();
  db.prepare(`INSERT INTO customer_password_resets VALUES('reset','reset-hash','alice','email-hash','password-hash',1,9999999999999,NULL)`).run();
  db.prepare(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,customer_id,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
    VALUES('order','P12345678','old-order-token','idem','alice','alice@example.invalid','{"address1":"1 Main"}','[]',100,0,100,'Standard',1)`).run();
  db.prepare(`INSERT INTO demo_order_item_previews VALUES('order',0,'image/png',?)`).run(Buffer.from('customer-alice'));
  db.prepare(`INSERT INTO demo_order_item_checkout_images VALUES('order',0,'image','customer','alice','image.png','image/png',?)`).run(Buffer.from('customer-alice'));
  db.prepare(`INSERT INTO demo_order_item_designs(order_id,item_index,identity_json,design_reference_json,created_at) VALUES('order',0,'{}','{}',1)`).run();
}

for (const durable of [false, true]) {
  test(`${durable ? 'Durable Object' : 'Node SQLite'}: permanently erase owned data, revoke all devices, retain independent orders and shared chunks`, async t => {
    const f = fixture(t, durable); seedPrivate(f);
    const second = f.tokens.createAppSession('alice');
    const response = await f.remove(); assert.equal(response.status,200);
    assert.deepEqual(await response.json(), {ok:true,deleted:true});
    assert.equal(response.headers.get('cache-control'),'no-store'); assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
    for (const table of ['customers','customer_app_sessions','customer_sessions','customer_addresses','customer_cart_items','customer_cart_mutations','customer_identities','customer_password_resets']) {
      const column = table === 'customers' ? 'id' : 'customer_id';
      assert.equal(f.db.prepare(`SELECT count(*) n FROM ${table} WHERE ${column}='alice'`).get().n,0,table);
    }
    for (const table of ['customization_drafts','customization_previews','customization_preview_views','customization_preview_view_versions','easy_customization_snapshots','customization_images']) {
      assert.equal(f.db.prepare(`SELECT count(*) n FROM ${table} WHERE owner_kind='customer' AND owner_id='alice'`).get().n,0,table);
      assert.equal(f.db.prepare(`SELECT count(*) n FROM ${table}`).get().n,2,'preserve guest and other account data');
    }
    assert.equal(f.tokens.customerFromAccessToken(f.app.accessToken),null);
    assert.equal(f.tokens.refreshAppSession(second.refreshToken),null);
    assert.equal(f.tokens.customerFromAccessToken(f.other.accessToken).id,'bob');
    assert.equal(f.auth.customerFromRequest(new NextRequest(origin,{headers:{cookie:'printine_customer_session='+f.browser.token}})),null);
    const order = f.db.prepare('SELECT * FROM demo_orders').get();
    assert.equal(order.customer_id,null); assert.notEqual(order.access_token_hash,'old-order-token');
    assert.equal(order.email,'alice@example.invalid'); assert.equal(order.total_cents,100);
    assert.equal(Buffer.from(f.db.prepare('SELECT bytes FROM demo_order_item_previews').get().bytes).toString(),'customer-alice');
    assert.equal(Buffer.from(f.db.prepare('SELECT bytes FROM demo_order_item_checkout_images').get().bytes).toString(),'customer-alice');
    if (durable) {
      assert.ok(f.native.prepare('SELECT 1 FROM _printine_blob_chunks WHERE hash=?').get(hash('customer-alice')));
      // A source shared with an order survives; an unshared original is removed.
      const before = f.native.prepare('SELECT COUNT(*) n FROM _printine_blob_chunks').get().n;
      assert.equal(before,3);
      assert.equal(f.native.prepare('SELECT 1 FROM _printine_blob_chunks WHERE hash=?').get(hash('unshared-private-original')),undefined);
    }
    assert.equal((await f.remove()).status,401);
    assert.equal(f.auth.loginCustomer('alice@example.invalid',password),null);
    assert.equal(f.native.prepare('PRAGMA foreign_key_check').all().length,0);
  });

  test(`${durable ? 'Durable Object' : 'Node SQLite'}: deletion rolls back if a later storage write fails`, async t => {
    const f = fixture(t,durable); seedPrivate(f);
    f.native.exec("CREATE TRIGGER fail_delete BEFORE DELETE ON customers WHEN OLD.id='alice' BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
    assert.equal((await f.remove()).status,500);
    assert.ok(f.db.prepare("SELECT 1 FROM customers WHERE id='alice'").get());
    assert.ok(f.db.prepare("SELECT 1 FROM customization_images WHERE owner_kind='customer' AND owner_id='alice'").get());
    assert.equal(f.db.prepare('SELECT access_token_hash FROM demo_orders').get().access_token_hash,'old-order-token');
    assert.ok(f.tokens.customerFromAccessToken(f.app.accessToken));
  });
}

test('reject unauthenticated, cross-origin, missing confirmation, forged owner and malformed bearer without deleting anyone', async t => {
  const f=fixture(t);
  for (const [body,headers,status] of [
    [f.body,{authorization:''},401],
    [f.body,{'x-printine-request':'0'},403],
    [f.body,{origin:'https://evil.example.invalid'},403],
    [{...f.body,confirmation:false},{},400],
    [{...f.body,customerId:'bob'},{},400],
    [{...f.body,email:'bob@example.invalid'},{},409],
    [f.body,{authorization:'Bearer invalid',cookie:'printine_customer_session='+f.browser.token},401],
    [{...f.body,currentPassword:'x'.repeat(5000)},{},400],
  ]) assert.equal((await f.remove(body,headers)).status,status);
  assert.equal(f.db.prepare('SELECT count(*) n FROM customers').get().n,2);
});

test('incorrect passwords retain the account and persist rate limiting across requests', async t => {
  const f=fixture(t);
  for(let n=0;n<5;n++) assert.equal((await f.remove({...f.body,currentPassword:'incorrect'})).status,n===4?429:403);
  assert.equal((await f.remove()).status,429);
  assert.ok(f.tokens.customerFromAccessToken(f.app.accessToken));
});

test('browser-cookie deletion uses the same password and CSRF checks', async t => {
  const f=fixture(t);
  const req=new NextRequest(origin+'/api/store/account/delete',{method:'POST',headers:{'content-type':'application/json','x-printine-request':'1',origin,cookie:'printine_customer_session='+f.browser.token},body:JSON.stringify(f.body)});
  assert.equal((await f.route.POST(req)).status,200);
});

test('passwordless accounts require a recent real sign-in, not a recently rotated access token', async t => {
  const f=fixture(t); f.db.prepare("UPDATE customers SET password_hash=NULL WHERE id='alice'").run();
  const requirements=await f.route.GET(f.request(undefined,{},'GET'));
  assert.deepEqual(await requirements.json(),{requiresPassword:false});
  f.db.prepare("UPDATE customer_app_sessions SET created_at=? WHERE customer_id='alice'").run(Math.floor(Date.now()/1000)-601);
  const denied=await f.remove({...f.body,currentPassword:undefined});
  assert.equal(denied.status,409);assert.equal((await denied.json()).code,'ACCOUNT_DELETE_REAUTH_REQUIRED');
  f.db.prepare("UPDATE customer_app_sessions SET created_at=? WHERE customer_id='alice'").run(Math.floor(Date.now()/1000));
  assert.equal((await f.remove({...f.body,currentPassword:undefined})).status,200);
});


test('an upload already reading its body cannot recreate files after account deletion', async t => {
  const f=fixture(t);
  const bytes=Buffer.alloc(48);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
  const form=new FormData();form.set('image',new File([bytes],'private.png',{type:'image/png'}));
  const encoded=new Request(origin,{method:'POST',body:form});
  const payload=new Uint8Array(await encoded.arrayBuffer());let source;
  const stream=new ReadableStream({start(controller){source=controller;}});
  const request=new NextRequest(origin+'/api/store/customization-images',{method:'POST',duplex:'half',
    headers:{'content-type':encoded.headers.get('content-type'),'x-printine-request':'1',authorization:'Bearer '+f.app.accessToken},body:stream});
  const uploading=f.load('app/api/store/customization-images/route.ts').POST(request);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await f.remove()).status,200);
  source.enqueue(payload);source.close();
  assert.equal((await uploading).status,401);
  assert.equal(f.db.prepare('SELECT count(*) n FROM customization_images').get().n,0);
  assert.throws(()=>f.load('lib/server/customization-drafts.ts').createOrLoadDraft({kind:'customer',id:'alice'},{}),error=>error.status===401);
});

test('a semi-custom save waiting on context cannot recreate a snapshot after deletion', async t => {
  const f=fixture(t);let release;
  const context=new Promise(resolve=>{release=resolve;});
  f.load('lib/server/easy-customization-context.ts').easyCustomizationContext=()=>context;
  const saving=f.load('lib/server/easy-cart-snapshots.ts').saveEasyCartSnapshot({kind:'customer',id:'alice'},[],
    {productId:'product',variantId:'variant',viewId:'front',workId:'work',workRevision:1,modelId:'model',modelVersion:1},origin);
  const rejected=assert.rejects(saving,error=>error.status===401);
  assert.equal((await f.remove()).status,200);
  release({workId:'work',revision:1,modelId:'model',modelVersion:1,previewViews:[{viewId:'front'}]});
  await rejected;
  assert.equal(f.db.prepare('SELECT count(*) n FROM easy_customization_snapshots').get().n,0);
});


for(const durable of [false,true])test(`${durable?'Durable Object':'Node SQLite'}: freeze a legacy order original before removing the editable library`,async t=>{
  const f=fixture(t,durable);seedPrivate(f);
  f.db.prepare("DELETE FROM demo_order_item_designs WHERE order_id='order'").run();
  const imageId='11111111-1111-4111-8111-111111111111',original=Buffer.from('legacy order original');
  f.db.prepare("INSERT INTO customization_images VALUES(?,'customer','alice','image/png','legacy.png',?,1)").run(imageId,original);
  const reference={print_areas:[{id:'front'}],design_data:{front:{objects:[{type:'image',src:'/api/store/customization-images/'+imageId}]}}};
  const items=[{designSnapshot:{draftId:'customer-alice',designReference:reference}}];
  f.db.prepare("UPDATE demo_orders SET items_json=? WHERE id='order'").run(JSON.stringify(items));
  assert.equal((await f.remove()).status,200);
  assert.deepEqual(Buffer.from(f.db.prepare('SELECT bytes FROM demo_order_item_artworks').get().bytes),original);
  assert.equal(f.db.prepare('SELECT count(*) n FROM demo_order_item_artwork_manifests').get().n,1);
  assert.equal(f.db.prepare("SELECT count(*) n FROM customization_images WHERE owner_kind='customer' AND owner_id='alice'").get().n,0);
  assert.deepEqual(JSON.parse(f.db.prepare('SELECT items_json FROM demo_orders').get().items_json),items);
});

test('erase account recovery deliveries while preserving independent customer and transaction mail',async t=>{
  const f=fixture(t);seedPrivate(f);
  for(const [id,template,to,orderId,sourceKey] of [
    ['reset-mail','password_reset','old-email@example.invalid',null,'reset'],
    ['changed-mail','password_changed','alice@example.invalid',null,'reset'],
    ['bob-mail','password_reset','bob@example.invalid',null,'bob-reset'],
    ['order-mail','order_created','alice@example.invalid','order','order'],
  ])f.db.prepare(`INSERT INTO email_deliveries(id,event_key,template,order_id,recipient,subject,message_json,provider,config_version,next_attempt_at,created_at)
    VALUES(?,?,?,?,?,'Test',?,'smtp',1,1,1)`).run(id,id,template,orderId,to,JSON.stringify({sourceKey,sensitive_encrypted:'fixture-only'}));
  assert.equal((await f.remove()).status,200);
  assert.deepEqual(f.db.prepare('SELECT id FROM email_deliveries ORDER BY id').all().map(row=>row.id),['bob-mail','order-mail']);
});
