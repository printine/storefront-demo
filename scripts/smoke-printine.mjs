import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../lib/server/password.ts';

const temp = mkdtempSync(join(tmpdir(), 'printine-smoke-'));
const dbPath = join(temp, 'store.sqlite');
const key = 'pk_dev_smoke_test_key_1234567890';
const token = randomBytes(32).toString('base64url');
const password = randomBytes(24).toString('base64url');
const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const appPort = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${appPort}`;
let available = true;
const model = { id: 'model-smoke', name: 'Real Catalog Model', description: 'A model from the Gateway', publishedVersion: 3, material: 'Cotton', productionProcess: 'Digital print', productionDaysMin: 2, productionDaysMax: 4, specs: [{ name: 'Size', values: ['S', 'M'] }], attributes: [{ code: 'fabric', label: 'Fabric', valueType: 'text', unit: null, value: 'Soft knit' }, { code: 'weight', label: 'Weight', valueType: 'number', unit: 'g', value: 120 }], categories: [{ name: 'Apparel' }], variants: [{ id: 'printine-size-s', name: 'Small', optionValues: { Size: 'S' }, salePrice: 18.50, saleCurrency: 'CNY', packaging: { lengthCm: 20, widthCm: 15, heightCm: 2, volumeCm3: 600, weightGrams: 180 } }, { id: 'printine-size-m', name: 'Medium', optionValues: { Size: 'M' }, salePrice: 20, saleCurrency: 'CNY', packaging: { lengthCm: 22, widthCm: 16, heightCm: 2, volumeCm3: 704, weightGrams: 190 } }], coverUrl: '/v1/models/model-smoke/cover' };
const replacement = { ...model, id: 'model-replacement', name: 'Replacement Model', publishedVersion: 4, variants: [{ id: 'new-variant', name: 'New', optionValues: { Size: 'New' } }] };
const zeroVariantModel = { ...model, id: 'model-zero-variants', name: 'Model Without Variants', publishedVersion: 5, variants: [] };
const design = { id: 'design-smoke', modelId: 'model-smoke', title: 'Designer Sample', revision: 2, mode: 'ready_to_buy', designer: { name: 'Ada' }, previewUrl: '/v1/design-products/design-smoke/preview' };
const easyDesign = { ...design, id: 'design-easy-smoke', title: 'Personalized Sample', mode: 'easy_customize', customization: { fields: [
  { placementId: 'front', layer_id: 'name', type: 'text', label: 'Your name', max_length: 24, permissions: { edit: true, color: true, font: false, move: false, resize: false } },
  { placementId: 'front', layer_id: 'photo', type: 'image', label: 'Your photo', permissions: { replace: true, move: false, resize: false, rotate: false, delete: false } },
  { placementId: 'front', layer_id: 'locked', type: 'text', label: 'Locked caption', max_length: 50, permissions: { edit: false, font: false, color: false, move: false, resize: false } },
] } };
easyDesign.modelVersion = 3;
easyDesign.model = { id: model.id, frozenVersion: 3, name: model.name, specifications: model.specs,
  material: model.material, productionProcess: model.productionProcess, attributes: model.attributes,
  productionDaysMin: 2, productionDaysMax: 4,
  variants: model.variants.map(({ id, name, optionValues, packaging }) => ({ id, name, optionValues, packaging })) };
easyDesign.customizationContext = { available: true, editable: true,
  url: `/v1/design-products/${easyDesign.id}/customization-context?revision=2` };
const easyAsset = id => `/v1/design-products/${easyDesign.id}/customization-assets/${id}.webp?revision=2`;
const easyContext = { schemaVersion: 1, workId: easyDesign.id, revision: 2, mode: 'easy_customize', modelId: model.id, modelVersion: 3,
  model: easyDesign.model, editable: true, customization: easyDesign.customization, approvedCustomization: easyDesign.customization, permissionIssues: [],
  manifest: { id: model.id, version: 3, variants: model.variants.map(({ id }) => ({ id })),
    placements: [{ id: 'front', widthMm: 200, heightMm: 300, maskAssetId: null }], assetFiles: { background: { fileName: 'background.webp' } },
    views: [{ id: 'studio', name: 'Studio', sourceAssetId: 'background', sourceUrl: easyAsset('background'), layers: [
      { id: 'bg', role: 'background', assetId: 'background', assetUrl: easyAsset('background'), frame: { x: 0, y: 0, width: 500, height: 500 } }] }] },
  designReference: { schemaVersion: 1, modelId: model.id, modelVersion: 3, design_data: { front: { objects: [
    { id: 'name', type: 'textbox', text: 'Approved 🌈 name', left: 1.23456789 },
    { id: 'photo', type: 'image', src: easyAsset('photo') }, { id: 'locked', type: 'textbox', text: 'Keep this caption' }] } }, is_partially_customized: 1 },
  assets: [{ id: 'photo', role: 'artwork', mime: 'image/webp', url: easyAsset('photo') }] };
const image = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
const gateway = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.headers.authorization !== `Bearer ${key}`) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Invalid key' } })); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/v1/key-info') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: { appId: 'app_smoke', workspaceId: 'ws_smoke', environment: 'development', scopes: ['models:read', 'designs:read'], keyStatus: 'active' }, error: null })); return; }
  if (url.pathname === '/v1/models') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ items: available ? [model, zeroVariantModel] : [], pagination: { page: 1, limit: 24, total: available ? 2 : 0, totalPages: 1 } })); return; }
  if (url.pathname === '/v1/design-products') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ items: [design, easyDesign], pagination: { page: 1, limit: 24, total: 2, totalPages: 1 } })); return; }
  if (url.pathname === '/v1/models/model-replacement' && available) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(replacement)); return; }
  if (url.pathname === '/v1/models/model-zero-variants' && available) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(zeroVariantModel)); return; }
  if (url.pathname === '/v1/models/model-smoke' && available) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(model)); return; }
  if (url.pathname === '/v1/design-products/design-smoke') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(design)); return; }
  if (url.pathname === '/v1/design-products/design-easy-smoke') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(easyDesign)); return; }
  if (url.pathname === '/v1/design-products/design-easy-smoke/customization-context' && url.searchParams.get('revision') === String(easyDesign.revision)) {
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(easyContext)); return;
  }
  if (url.pathname.startsWith('/v1/design-products/design-easy-smoke/customization-assets/') && url.searchParams.get('revision') === String(easyDesign.revision)) {
    res.setHeader('Content-Type', 'image/webp'); res.end(image); return;
  }
  if (url.pathname.endsWith('/cover') || url.pathname.endsWith('/preview')) { res.setHeader('Content-Type', 'image/webp'); res.end(image); return; }
  res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Not found' } }));
});
await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
const gatewayPort = gateway.address().port;
const db = new DatabaseSync(dbPath);
db.exec(readFileSync('db/schema.sql', 'utf8'));
const now = Math.floor(Date.now() / 1000);
db.prepare("INSERT INTO admin_users (id,name,email,password_hash,role,created_at,updated_at) VALUES ('owner','Smoke Owner','smoke@example.com',?,'owner',?,?)").run(hashPassword(password), now, now);
db.prepare("INSERT INTO admin_sessions (token_hash,user_id,created_at,expires_at) VALUES (?, 'owner', ?, ?)").run(createHash('sha256').update(token).digest('hex'), now, now + 3600);
db.prepare("INSERT INTO store_products (id,source_kind,customization_mode,source_id,source_version,title,slug,status,created_at,updated_at) VALUES ('prd_legacy_zero','model','full_custom','model-legacy',1,'Legacy Model','legacy-model','draft',?,?)").run(now, now);
db.close();
const child = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', String(appPort)], { env: { ...process.env, PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION: "v1", PRINTINE_CREDENTIAL_PREVIOUS_KEYS: "", PRINTINE_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString("hex"), PRINTINE_DB_PATH: dbPath, PRINTINE_API_BASE_URL: `http://127.0.0.1:${gatewayPort}` }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
child.stdout.on('data', chunk => serverLog += chunk);
child.stderr.on('data', chunk => serverLog += chunk);
async function call(path, method = 'GET', body, auth = true, extraHeaders = {}) {
  const response = await fetch(base + path, { method, headers: { ...(auth ? { Cookie: `printine_admin_session=${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'x-printine-request': '1' } : {}), ...extraHeaders }, body: body ? JSON.stringify(body) : undefined });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : await response.text();
  return { status: response.status, data };
}
async function connect(apiKey) {
  const verified = await call('/api/admin/settings/credentials/reauth', 'POST', { scope: 'printine', password });
  assert.equal(verified.status, 200);
  return call('/api/admin/printine/connection', 'POST', { action: 'connect', apiKey }, true, {
    'x-printine-credential-authorization': verified.data.authorization,
  });
}
try {
  for (let attempt = 0; attempt < 60; attempt++) { try { if ((await fetch(base + '/api/admin/printine/connection')).status === 401) break; } catch {} await new Promise(resolve => setTimeout(resolve, 250)); }
  assert.equal((await call('/api/admin/printine/connection', 'GET', undefined, false)).status, 401);
  assert.equal((await call('/api/admin/printine/connection')).data.connected, false);
  assert.equal((await call('/api/admin/printine/connection', 'POST', { action: 'connect', apiKey: key })).status, 403);
  assert.equal((await connect('bad_bad_bad_bad_bad')).status, 401);
  const connected = await connect(key);
  assert.equal(connected.status, 200);
  assert.equal(connected.data.appId, 'app_smoke');
  assert.ok(!JSON.stringify(connected.data).includes(key));
  assert.ok(!readFileSync(dbPath).includes(key));
  assert.equal((await call('/api/admin/printine/connection', 'POST', { action: 'verify' })).status, 200);
  assert.equal((await call('/api/admin/printine/catalog?kind=model')).data.items[0].id, model.id);
  assert.equal((await call('/api/admin/printine/catalog?kind=design_product')).data.items[0].id, design.id);
  const legacy = await call('/api/admin/products/prd_legacy_zero');
  assert.equal(legacy.status, 200);
  assert.equal(legacy.data.product.variants.length, 1);
  assert.equal(legacy.data.product.variants[0].title, 'Default');
  assert.equal(legacy.data.product.variants[0].sourceVariantId, null);
  const importedDesign = await call('/api/admin/products', 'POST', { sourceKind: 'design_product', sourceId: design.id });
  assert.equal(importedDesign.status, 201);
  assert.equal(importedDesign.data.product.customizationMode, 'ready_to_buy');
  assert.equal(importedDesign.data.product.variants.length, 1);
  assert.equal((await call('/api/admin/printine/images/design_product/design-smoke')).status, 200);
  const easyImported = await call('/api/admin/products', 'POST', { sourceKind: 'design_product', sourceId: easyDesign.id });
  assert.equal(easyImported.status, 201, JSON.stringify(easyImported.data));
  assert.equal(easyImported.data.product.customizationMode, 'easy_customize');
  assert.equal((await call(`/api/admin/products/${easyImported.data.product.id}`, 'PATCH', { status: 'published', variants: easyImported.data.product.variants.map(variant => ({ id: variant.id, title: variant.title, sku: variant.sku, priceCents: 1900 })) })).status, 200);
  const contextUrl = `/api/store/customization-context?productId=${easyImported.data.product.id}&variantId=${easyImported.data.product.variants[0].id}`;
  const editor = await call(contextUrl, 'GET', undefined, false);
  assert.equal(editor.status, 200, JSON.stringify(editor.data));
  const easyUrl = `${base}/products/printine/${easyImported.data.product.slug}`;
  const easyPage = await fetch(easyUrl);
  assert.equal(easyPage.status, 200);
  const easyHtml = await easyPage.text();
  // The shell streams before the editor hydrates. Only the checked, approved template is bootstrapped.
  assert.match(easyHtml, /aria-label="Loading personalization"/);
  assert.ok(!easyHtml.includes(key));
  assert.match(easyHtml, /Personalized Sample/);
  assert.equal(editor.data.model.specifications[0].name, 'Size');
  assert.ok(!easyHtml.includes(easyAsset('photo'))); // Public editor gets the localized asset URL.
  assert.deepEqual(editor.data.approvedCustomization.fields, easyDesign.customization.fields);
  assert.deepEqual(editor.data.customization.fields.map(({ layer_id, permissions }) => [layer_id, permissions.edit || permissions.replace || false]), [
    ['name', true], ['photo', true], ['locked', false],
  ]);
  assert.equal(editor.data.customization.fields[0].max_length, 24);
  assert.equal(editor.data.capabilities.editable, true);
  assert.equal(editor.data.modelVersion, 3);
  assert.equal(editor.data.productInfo.price, 19);
  assert.equal(editor.data.store.sourceVariantId, model.variants[0].id);
  assert.equal(editor.data.designReference.design_data.front.objects[0].left, 1.23456789);
  assert.equal(editor.data.designReference.design_data.front.objects[0].text, 'Approved 🌈 name');
  assert.equal(editor.data.capabilities.checkout, false);
  const selected = await call(`${contextUrl}&modelVariantId=${model.variants[0].id}`, 'GET', undefined, false);
  assert.equal(selected.status, 200);
  assert.equal(selected.data.capabilities.checkout, true);
  const approvedPhoto = await fetch(base + editor.data.designReference.design_data.front.objects[1].src);
  assert.equal(approvedPhoto.status, 200);
  assert.deepEqual(Buffer.from(await approvedPhoto.arrayBuffer()), image);
  easyDesign.customizationContext.editable = false;
  easyContext.editable = false;
  const readonly = await call(contextUrl, 'GET', undefined, false);
  assert.equal(readonly.status, 200);
  assert.equal(readonly.data.capabilities.editable, false);
  easyDesign.customizationContext.editable = true;
  easyContext.editable = true;
  easyDesign.revision++;
  const stalePage = await fetch(easyUrl);
  const staleHtml = await stalePage.text();
  // Next can surface notFound in the stream after sending headers.
  assert.ok(stalePage.status === 404 || (stalePage.status === 200 && staleHtml.includes('NEXT_HTTP_ERROR_FALLBACK;404')));
  assert.ok(!staleHtml.includes('Approved 🌈 name'));
  assert.equal((await call(contextUrl, 'GET', undefined, false)).status, 404);
  const stalePhoto = await fetch(base + editor.data.designReference.design_data.front.objects[1].src);
  assert.equal(stalePhoto.status, 404);
  easyDesign.revision--;

  // A detail-page guest has no Full Custom draft: upload issues private ownership.
  const photoUpload = async (headers = {}) => {
    const form = new FormData(); form.append('image', new Blob([image], { type: 'image/webp' }), 'photo.webp');
    return fetch(`${base}/api/store/customization-images`, { method: 'POST', headers, body: form });
  };
  assert.equal((await photoUpload()).status, 403);
  assert.equal((await photoUpload({ 'x-printine-request': '1', Origin: 'https://untrusted.example' })).status, 403);
  const uploadedPhoto = await photoUpload({ 'x-printine-request': '1' });
  assert.equal(uploadedPhoto.status, 201);
  const ownership = uploadedPhoto.headers.get('set-cookie');
  assert.ok(ownership?.includes('HttpOnly'));
  assert.ok(ownership.includes('SameSite=lax'));
  const cookie = ownership.split(';')[0];
  const photo = await uploadedPhoto.json();
  assert.equal((await fetch(base + photo.url)).status, 404);
  const ownedPhoto = await fetch(base + photo.url, { headers: { Cookie: cookie } });
  assert.equal(ownedPhoto.status, 200);
  assert.deepEqual(Buffer.from(await ownedPhoto.arrayBuffer()), image);
  const otherGuest = await photoUpload({ 'x-printine-request': '1' });
  assert.equal(otherGuest.status, 201);
  assert.equal((await fetch(base + photo.url, { headers: { Cookie: otherGuest.headers.get('set-cookie').split(';')[0] } })).status, 404);
  const imageLibrary = await fetch(`${base}/api/store/customization-images`, { headers: { Cookie: cookie } });
  assert.equal((await imageLibrary.json()).total, 1);
  const imported = await call('/api/admin/products', 'POST', { sourceKind: 'model', sourceId: model.id });
  assert.equal(imported.status, 201, JSON.stringify(imported.data));
  assert.equal(imported.data.product.status, 'draft');
  assert.equal(imported.data.product.customizationMode, 'full_custom');
  assert.deepEqual(imported.data.product.variants.map(item => item.sourceVariantId), ['printine-size-s', 'printine-size-m']);
  assert.deepEqual(imported.data.product.options.map(item => item.name), ['Size']);
  assert.equal((await call(`/api/admin/products/${imported.data.product.id}/model-details`, 'GET', undefined, false)).status, 401);
  const modelDetails = await call(`/api/admin/products/${imported.data.product.id}/model-details`);
  assert.equal(modelDetails.status, 200);
  assert.equal(modelDetails.data.details.productionDaysMax, 4);
  assert.equal(modelDetails.data.details.attributes[0].value, 'Soft knit');
  assert.equal(modelDetails.data.details.variants[0].packaging.weightGrams, 180);
  assert.equal(modelDetails.data.details.variants[0].salePrice, 18.50);
  assert.equal(modelDetails.data.details.variants[0].saleCurrency, 'CNY');
  assert.ok(!JSON.stringify(modelDetails.data).includes('costPrice'));
  const merchantPresentation = {
    sizeChart: imported.data.product.variants.map((variant, index) => ({ variantId: variant.id, lengthCm: index ? 22 : '21.5', widthCm: 15, heightCm: 2, weightGrams: 180, volumeCm3: 600 })),
    productionDaysMin: 3,
    productionDaysMax: 6,
  };
  const merchantAttributes = [{ code: 'fabric', label: 'Fabric', value: 'Merchant knit' }, { code: 'care', label: 'Care', value: 'Cold wash' }];
  assert.equal((await call(`/api/admin/products/${imported.data.product.id}`, 'PATCH', { modelPresentation: { ...merchantPresentation, sizeChart: [{ ...merchantPresentation.sizeChart[0], variantId: 'wrong-variant' }] } })).status, 400);
  assert.equal((await call(`/api/admin/products/${imported.data.product.id}`, 'PATCH', { modelPresentation: { ...merchantPresentation, productionDaysMin: 7 } })).status, 400);
  const savedPresentation = await call(`/api/admin/products/${imported.data.product.id}`, 'PATCH', { modelPresentation: merchantPresentation, productAttributes: merchantAttributes });
  assert.equal(savedPresentation.status, 200, JSON.stringify(savedPresentation.data));
  assert.equal(savedPresentation.data.product.modelPresentation.sizeChart[0].lengthCm, 21.5);
  assert.equal(savedPresentation.data.product.modelPresentation.productionDaysMax, 6);
  assert.equal((await call(`/api/admin/products/${imported.data.product.id}`)).data.product.productAttributes[1].value, 'Cold wash');
  assert.equal((await call(`/api/admin/products/${imported.data.product.id}/model-details`)).data.details.variants[0].salePrice, 18.50);

  const zero = await call('/api/admin/products', 'POST', { sourceKind: 'model', sourceId: zeroVariantModel.id });
  assert.equal(zero.status, 201, JSON.stringify(zero.data));
  assert.equal(zero.data.product.variants.length, 1);
  assert.equal(zero.data.product.variants[0].title, 'Default');
  assert.equal(zero.data.product.variants[0].sourceVariantId, null);
  assert.deepEqual(zero.data.product.options, []);
  const zeroVariant = zero.data.product.variants[0];
  const zeroPriced = await call(`/api/admin/products/${zero.data.product.id}`, 'PATCH', { status: 'published', variants: [{ id: zeroVariant.id, title: zeroVariant.title, sku: 'STORE-ZERO', priceCents: 2200, compareAtCents: 2800, status: 'active' }] });
  assert.equal(zeroPriced.status, 200, JSON.stringify(zeroPriced.data));
  assert.equal(zeroPriced.data.product.variants[0].sku, 'STORE-ZERO');
  assert.equal(zeroPriced.data.product.variants[0].compareAtCents, 2800);
  const defaultPage = await fetch(`${base}/products/printine/${zeroPriced.data.product.slug}`);
  assert.equal(defaultPage.status, 200);
  const defaultDetail = await defaultPage.text();
  assert.match(defaultDetail, /Model Without Variants/);
  assert.ok(defaultDetail.includes('Cotton'));
  assert.ok(defaultDetail.includes('Digital print'));
  assert.ok(defaultDetail.includes('120 g')); // Source units belong in the editable value, not a third merchant field.
  const id = imported.data.product.id;
  assert.equal((await call(`/api/admin/products/${id}`, 'PATCH', { status: 'published' })).status, 409);
  const upload = async () => {
    const form = new FormData();
    form.append('image', new Blob([image], { type: 'image/webp' }), 'product.webp');
    const response = await fetch(base + '/api/admin/catalog-images', { method: 'POST', headers: { Cookie: `printine_admin_session=${token}`, 'x-printine-request': '1' }, body: form });
    assert.equal(response.status, 201);
    return (await response.json()).imageId;
  };
  const firstImage = await upload();
  const secondImage = await upload();
  const priced = imported.data.product.variants.map((item, index) => ({ id: item.id, title: index === 0 ? 'Shop Small' : item.title, sku: item.sku, priceCents: 1900 + index * 100, compareAtCents: 2900 + index * 100 }));
  const published = await call(`/api/admin/products/${id}`, 'PATCH', { title: 'Live Printine Model', status: 'published', slug: 'live-printine-model', seoTitle: 'Live Model SEO', seoDescription: 'Printed cap with custom options.', tags: ['gift'], imageIds: [firstImage, secondImage], variants: priced, categoryIds: ['cat_apparel'], collectionIds: [] });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  assert.deepEqual(published.data.product.categoryIds, ['cat_apparel']);
  assert.equal(published.data.product.seoTitle, 'Live Model SEO');
  assert.deepEqual(published.data.product.tags, ['gift']);
  assert.deepEqual(published.data.product.imageIds, [firstImage, secondImage]);
  assert.equal(published.data.product.imageId, firstImage);
  assert.equal(published.data.product.variants[0].title, 'Shop Small');
  assert.equal(published.data.product.variants[0].sourceVariantId, 'printine-size-s');
  assert.deepEqual(published.data.product.variants[0].optionValues, { Size: 'S' });
  assert.equal((await call(`/api/admin/products/${id}`, 'PATCH', { variants: [{ ...priced[0], id: 'wrong-id' }, priced[1]] })).status, 400);
  assert.equal((await call(`/api/admin/products/${id}`, 'PATCH', { sourceKind: 'manual' })).status, 409);
  const shopPage = await (await fetch(base + '/shop')).text();
  assert.ok(shopPage.includes('Live Printine Model'));
  assert.ok(shopPage.includes('/products/printine/live-printine-model'));
  assert.equal((await fetch(`${base}/products/printine/live-printine-model`)).status, 200);
  const idRedirect = await fetch(`${base}/products/printine/${id}`, { redirect: 'manual' });
  if (idRedirect.status === 307) {
    assert.equal(new URL(idRedirect.headers.get('location'), base).pathname, '/products/printine/live-printine-model');
  } else {
    assert.equal(idRedirect.status, 200);
    assert.match(await idRedirect.text(), /NEXT_REDIRECT;[^;]+;\/products\/printine\/live-printine-model;307/);
  }
  const detailResponse = await fetch(`${base}/products/printine/live-printine-model`);
  assert.equal(detailResponse.status, 200);
  const detailHtml = await detailResponse.text();
  assert.ok(detailHtml.includes('Merchant knit'));
  assert.ok(detailHtml.includes('21.5 cm'));
  assert.ok(detailHtml.includes('3–6 days'));
  assert.ok(detailHtml.includes('Shop Small'));
  assert.ok(detailHtml.includes('<title>Live Model SEO | Printine Demo</title>'));
  assert.ok(detailHtml.includes('<meta name="description" content="Printed cap with custom options."'));
  assert.ok(detailHtml.includes(`/api/store/catalog-images/${firstImage}`));
  assert.ok(detailHtml.includes(`/api/store/catalog-images/${secondImage}`));
  const reordered = await call(`/api/admin/products/${id}`, 'PATCH', { imageIds: [secondImage, firstImage] });
  assert.equal(reordered.status, 200);
  assert.equal(reordered.data.product.imageId, secondImage);
  assert.deepEqual(reordered.data.product.imageIds, [secondImage, firstImage]);
  assert.equal((await call(`/api/admin/products/${id}`, 'PATCH', { imageIds: [secondImage, secondImage] })).status, 400);
  assert.equal((await call(`/api/admin/products/${id}`, 'PATCH', { imageIds: [secondImage] })).status, 200);
  // Removing a gallery association retains the file in the shared Files library.
  assert.equal((await fetch(`${base}/api/store/catalog-images/${firstImage}`)).status, 200);
  assert.equal((await fetch(`${base}/api/store/printine-images/${id}`)).status, 200);
  assert.equal((await call(`/api/admin/products/${id}/replace-model`, 'POST', { modelId: replacement.id, confirmReset: false })).status, 400);
  const replaced = await call(`/api/admin/products/${id}/replace-model`, 'POST', { modelId: replacement.id, confirmReset: true });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.data));
  assert.equal(replaced.data.product.status, 'draft');
  assert.equal(replaced.data.product.variants.length, 1);
  assert.deepEqual(replaced.data.product.categoryIds, ['cat_apparel']);
  assert.equal(replaced.data.product.variants[0].sourceVariantId, 'new-variant');
  assert.equal(replaced.data.product.variants[0].priceCents, null);
  assert.equal(replaced.data.product.variants[0].compareAtCents, null);
  assert.equal(replaced.data.product.modelPresentation, null);
  assert.equal(replaced.data.product.productAttributes, null);
  assert.ok(!priced.some(item => item.sku === replaced.data.product.variants[0].sku));
  const replacementVariant = replaced.data.product.variants[0];
  assert.equal((await call(`/api/admin/products/${id}`, 'PATCH', { status: 'published', variants: [{ id: replacementVariant.id, title: replacementVariant.title, sku: replacementVariant.sku, priceCents: 2900 }] })).status, 200);
  assert.ok((await (await fetch(base + '/shop')).text()).includes('Replacement Model'));
  const manual = await call('/api/admin/products', 'POST', { sourceKind: 'manual', title: 'Manual smoke', sku: 'SMOKE-001', description: 'Local item' });
  assert.equal(manual.status, 201, JSON.stringify(manual.data));
  assert.equal(manual.data.product.customizationMode, 'standard');
  assert.equal((await call(`/api/admin/products/${manual.data.product.id}`, 'PATCH', { modelPresentation: merchantPresentation })).status, 409);
  assert.equal((await call(`/api/admin/products/${manual.data.product.id}`, 'PATCH', { productAttributes: [{ code: 'material', label: 'Material', value: 'Ceramic' }] })).data.product.productAttributes[0].value, 'Ceramic');
  assert.equal((await call(`/api/admin/products/${manual.data.product.id}`, 'PATCH', { status: 'published', variants: [{ ...manual.data.product.variants[0], priceCents: 2500 }] })).status, 200);
  assert.equal((await call(`/api/admin/products/${manual.data.product.id}`, 'DELETE', { confirmName: 'wrong' })).status, 409);
  assert.equal((await call(`/api/admin/products/${manual.data.product.id}`, 'DELETE', { confirmName: 'Manual smoke' })).status, 200);
  const refreshed = await call(`/api/admin/products/${importedDesign.data.product.id}/refresh-design`, 'POST');
  assert.equal(refreshed.status, 200);
  const replacementUrl = `${base}/products/printine/live-printine-model`;
  const replacementMediaUrl = `${base}/api/store/printine-images/${id}`;
  assert.equal((await fetch(replacementUrl)).status, 200);
  assert.equal((await fetch(replacementMediaUrl)).status, 200);
  available = false;
  const withdrawn = await fetch(replacementUrl);
  const withdrawnHtml = await withdrawn.text();
  assert.ok(withdrawn.status === 404 || (withdrawn.status === 200 && withdrawnHtml.includes('NEXT_HTTP_ERROR_FALLBACK;404')));
  assert.ok(!withdrawnHtml.includes('Replacement Model'));
  const withdrawnMedia = await fetch(replacementMediaUrl);
  assert.equal(withdrawnMedia.status, 404);
  assert.equal(withdrawnMedia.headers.get('cache-control'), 'private, no-store');
  assert.equal((await withdrawnMedia.arrayBuffer()).byteLength, 0);
  // Catalog cards use the local merchant listing. A live source withdrawal denies detail and media immediately.
  const catalog = await fetch(base + '/shop');
  assert.equal(catalog.status, 200);
  const catalogHtml = await catalog.text();
  assert.match(catalogHtml, /Replacement Model/);
  assert.match(catalogHtml, /\/products\/printine\/live-printine-model/);
  assert.equal((await call(`/api/admin/products/${id}`, 'PATCH', { status: 'draft' })).status, 200);
  assert.doesNotMatch(await (await fetch(base + '/shop')).text(), /\/products\/printine\/live-printine-model/);
  console.log('Printine integration smoke passed: key, Easy Customize permissions and revision pinning, private guest photo ownership, editor fields, zero-variant fallback, migration, model presentation overrides and reset, source CNY cost, manual/design flows, revocation.');
} catch (error) { console.error(error); console.error(serverLog.slice(-3000)); process.exitCode = 1; }
finally { child.kill('SIGTERM'); gateway.close(); rmSync(temp, { recursive: true, force: true }); }
