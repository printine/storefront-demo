import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { NextRequest } from 'next/server.js';
import { createModelVersionFixture } from './helpers/model-version-fixture.mjs';

const imageId = '00000000-0000-4000-8000-000000000001';
const bytes = new Uint8Array([137,80,78,71,13,10,26,10]);
function fixture(t) {
  const f = createModelVersionFixture(t);
  f.db.prepare('INSERT INTO catalog_images(id,mime_type,bytes,created_at) VALUES(?,?,?,1)').run(imageId,'image/png',bytes);
  f.db.prepare('INSERT INTO store_product_images(product_id,image_id,sort_order) VALUES(?,?,0)').run('product',imageId);
  return f;
}
const request = () => new Request('https://shop.test/cover');

test('admin cover uses the merchant upload without remote catalog I/O; hidden uploads are skipped', async t => {
  const f = fixture(t), product = f.products.getProduct('product');
  product.mediaPreferences = { order: ['upload:'+imageId,'source:view:new'], hidden: [] };
  const cover = await f.media.proxyAdminProductCover(request(),product);
  assert.equal(cover.status,200); assert.equal(cover.headers.get('content-type'),'image/png');
  assert.equal(cover.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(new Uint8Array(await cover.arrayBuffer()),bytes); assert.deepEqual(f.state.requests,[]);
  product.mediaPreferences.hidden = ['upload:'+imageId];
  const source = await f.media.proxyAdminProductCover(request(),product);
  assert.equal(source.headers.get('content-type'),'image/webp');
  assert.ok(f.state.requests.some(path => path.endsWith('/media/view%3Anew?version=3')));
});

test('draft covers follow the latest Model gallery and respect selected source cover, hidden media and stale preferences', async t => {
  const f = fixture(t), product = f.products.getProduct('product'); product.status = 'draft';
  product.mediaPreferences = {order:['source:video:one','source:stale','source:view:new','upload:'+imageId],hidden:[]};
  const response = await f.media.proxyAdminProductCover(request(),product);
  assert.equal(response.status,200); assert.equal(response.headers.get('content-type'),'image/webp');
  product.mediaPreferences.hidden = ['source:view:new'];
  assert.equal((await f.media.proxyAdminProductCover(request(),product)).headers.get('content-type'),'image/png');
  product.sourceImageHidden = true;
  f.state.requests.length = 0;
  assert.equal((await f.media.proxyAdminProductCover(request(),product)).status,200); assert.deepEqual(f.state.requests,[]);
});

test('covers retain local uploads during an upstream failure and never borrow artwork from a mismatched App', async t => {
  const f = fixture(t), product = f.products.getProduct('product');
  product.mediaPreferences = {order:['source:view:new'],hidden:[]}; f.state.available = false;
  assert.equal((await f.media.proxyAdminProductCover(request(),product)).headers.get('content-type'),'image/png');
  product.imageIds=[];product.imageUrls=[];
  assert.equal((await f.media.proxyAdminProductCover(request(),product)).status,404);
  f.state.available = true; f.state.connection.appId='another-app'; f.state.requests.length=0;
  assert.equal((await f.media.proxyAdminProductCover(request(),product)).status,404); assert.deepEqual(f.state.requests,[]);
  product.sourceKind='manual';product.imageIds=[imageId];product.imageUrls=['/api/store/catalog-images/'+imageId];
  assert.equal((await f.media.proxyAdminProductCover(request(),product)).status,200);
});

test('cover route requires an admin session, supports draft products and handles missing products',async t=>{
  const f=fixture(t), route=f.load(resolve('app/api/admin/products/[id]/cover/route.ts'));
  f.db.exec("UPDATE store_products SET status='draft'");
  f.db.prepare('INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('staff','QA','qa@example.invalid','unused','staff','active',1,1);
  f.db.prepare('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(createHash('sha256').update('qa-token').digest('hex'),'staff',1,Math.floor(Date.now()/1000)+3600);
  const req = authenticated => new NextRequest('https://shop.test/api/admin/products/product/cover',{headers:authenticated?{cookie:'printine_admin_session=qa-token'}:{}});
  const params={params:Promise.resolve({id:'product'})};
  assert.equal((await route.GET(req(false),params)).status,401);
  assert.equal((await route.GET(req(true),params)).status,200);
  assert.equal((await route.GET(req(true),{params:Promise.resolve({id:'missing'})})).status,404);
});
