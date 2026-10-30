import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { resolve } from 'node:path';
import ts from 'typescript';

const KEY = 'printine_stripe_checkout';

async function complete(t, { pending, auth = null }) {
  const previous = { window: globalThis.window, fetch: globalThis.fetch,
    storage: Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage') };
  const entries = new Map(pending === undefined ? [] : [[KEY, pending]]);
  let cleared = 0, refreshed = 0;
  const routes = [], effects = [];
  globalThis.window = {
    location: { search: '?session_id=cs_test_fixture' },
    clearTimeout() {},
    sessionStorage: {
      getItem: key => entries.get(key) ?? null,
      removeItem: key => entries.delete(key),
    },
  };
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: globalThis.window.sessionStorage });
  t.after(() => {
    globalThis.window = previous.window;
    globalThis.fetch = previous.fetch;
    if (previous.storage) Object.defineProperty(globalThis, 'sessionStorage', previous.storage);
    else delete globalThis.sessionStorage;
  });
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/store/checkout/stripe/confirm');
    assert.deepEqual(JSON.parse(options.body), { sessionId: 'cs_test_fixture' });
    return { ok: true, json: async () => ({ orderNo: 'PTEST0001', paymentStatus: 'paid' }) };
  };
  const path = resolve('app/(store)/checkout/complete/page.tsx');
  const mod = new Module(path), require = createRequire(path);
  mod.require = id => {
    if (id === 'react') return {
      useEffect: effect => effects.push(effect),
      useRef: initial => ({ current: initial }),
      useState: initial => [initial, () => {}],
    };
    if (id === 'next/navigation') return { useRouter: () => ({ replace: path => routes.push(path) }) };
    if (id === 'next/link') return { __esModule: true, default: 'a' };
    if (id === '@/lib/store') return {
      useStore: () => ({ auth, authReady: true }),
      clearCart: async () => { cleared++; },
      refreshAccountCart: async () => { refreshed++; },
    };
    if (id === '@/lib/checkout-payment') return { STRIPE_PENDING_KEY: KEY };
    return require(id);
  };
  mod._compile(ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText, path);
  mod.exports.default();
  const cleanup = effects[0]();
  await new Promise(resolve => setImmediate(resolve));
  cleanup?.();
  return { cleared, refreshed, routes, entries };
}

test('an App payment return never clears an unrelated browser guest bag', async t => {
  const result = await complete(t, {});
  assert.equal(result.cleared, 0);
  assert.equal(result.refreshed, 0);
  assert.deepEqual(result.routes, []);
});
test('a Web guest checkout still clears its own bag and opens its order', async t => {
  const result = await complete(t, { pending: JSON.stringify({ orderNo: 'PTEST0001', accessToken: 'gst_fixture' }) });
  assert.equal(result.cleared, 1);
  assert.equal(result.entries.has(KEY), false);
  assert.deepEqual(result.routes, ['/orders/PTEST0001?access_token=gst_fixture']);
});
test('a different pending browser checkout is retained after an App payment', async t => {
  const pending = JSON.stringify({ orderNo: 'POTHER0001', accessToken: 'gst_other' });
  const result = await complete(t, { pending });
  assert.equal(result.cleared, 0);
  assert.equal(result.entries.get(KEY), pending);
  assert.deepEqual(result.routes, []);
});
test('malformed or incomplete browser state cannot clear the guest bag', async t => {
  for (const pending of ['{', JSON.stringify({ orderNo: 'PTEST0001' })]) {
    await t.test(pending, async t => {
      const result = await complete(t, { pending });
      assert.equal(result.cleared, 0);
      assert.equal(result.entries.get(KEY), pending);
    });
  }
});
test('account return refreshes the authoritative bag and keeps another pending intent', async t => {
  const pending = JSON.stringify({ orderNo: 'POTHER0001', accessToken: 'gst_other' });
  const result = await complete(t, { pending, auth: { id: 'customer' } });
  assert.equal(result.cleared, 0);
  assert.equal(result.refreshed, 1);
  assert.equal(result.entries.get(KEY), pending);
  assert.deepEqual(result.routes, ['/orders/PTEST0001']);
});
