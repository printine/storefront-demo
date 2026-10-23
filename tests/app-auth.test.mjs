import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { NextRequest } from 'next/server.js';
import ts from 'typescript';

const password = 'a-private-test-password';
const origin = 'https://shop.example.invalid';
const sha = value => createHash('sha256').update(value).digest('hex');
function fixture(t, durable = false) {
  const native = new DatabaseSync(':memory:');
  t.after(() => native.close());
  native.exec(readFileSync('db/schema.sql', 'utf8'));
  const cache = new Map();
  let db = native;
  function load(file) {
    file = resolve(file);
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file), req = createRequire(file);
    cache.set(file, mod);
    mod.require = id => {
      if (!id.startsWith('.') && !id.startsWith('@/')) return req(id);
      const path = id.startsWith('@/') ? resolve(id.slice(2) + '.ts') : resolve(dirname(file), id + '.ts');
      if (path === resolve('lib/server/db.ts')) return { getDb: () => db };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, file);
    return mod.exports;
  }
  if (durable) {
    const { DurableDatabase } = load('cloudflare/durable-database.ts');
    let counter = 0;
    db = new DurableDatabase({
      sql: { exec(query, ...values) {
        const statement = native.prepare(query);
        const rows = statement.all(...values.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v));
        return { toArray: () => rows, [Symbol.iterator]: function* () { yield* rows; } };
      } },
      transactionSync(work) {
        const id = 'tx_' + (++counter);
        native.exec('SAVEPOINT ' + id);
        try { const answer = work(); native.exec('RELEASE ' + id); return answer; }
        catch (error) { native.exec('ROLLBACK TO ' + id + '; RELEASE ' + id); throw error; }
      },
    }).asNodeDatabase();
  }
  const { hashPassword } = load('lib/server/password.ts');
  const hash = hashPassword(password);
  for (const id of ['alice', 'bob']) native.prepare(`INSERT INTO customers
    (id,first_name,last_name,email,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,1,1)`)
    .run(id, id, 'Buyer', `${id}@example.invalid`, hash);
  const auth = load('lib/server/auth.ts'), tokens = load('lib/server/app-tokens.ts');
  const route = name => load(`app/api/store/${name}/route.ts`);
  const request = (path, body, headers = {}, method = body === undefined ? 'GET' : 'POST') => new NextRequest(origin + '/api/store/' + path, {
    method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json', 'x-printine-request': '1' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const login = async (email = 'alice@example.invalid') => {
    const response = await route('auth/token').POST(request('auth/token', { email, password }));
    assert.equal(response.status, 200);
    return response.json();
  };
  const me = access => route('account/me').GET(request('account/me', undefined, { authorization: `Bearer ${access}` }));
  const refresh = token => route('auth/refresh').POST(request('auth/refresh', { refreshToken: token }));
  return { db: native, load, auth, tokens, route, request, login, me, refresh };
}

for (const durable of [false, true]) {
  test(`${durable ? 'Durable Object' : 'Node SQLite'}: native login, rotation, replay detection and independent devices`, async t => {
    const f = fixture(t, durable), first = await f.login(), other = await f.login();
    assert.equal(first.tokenType, 'Bearer');
    assert.equal(first.expiresIn, 900);
    assert.equal(first.refreshExpiresIn, 30 * 86400);
    assert.equal((await (await f.me(first.accessToken)).json()).customer.id, 'alice');
    const response = await f.refresh(first.refreshToken), rotated = await response.json();
    assert.equal(response.status, 200);
    assert.notEqual(rotated.accessToken, first.accessToken);
    assert.notEqual(rotated.refreshToken, first.refreshToken);
    assert.equal((await f.me(first.accessToken)).status, 401);
    assert.equal((await f.me(rotated.accessToken)).status, 200);
    // An old refresh replay commits revocation of its entire device family.
    assert.equal((await f.refresh(first.refreshToken)).status, 401);
    assert.equal((await f.me(rotated.accessToken)).status, 401);
    assert.equal((await f.refresh(rotated.refreshToken)).status, 401);
    assert.equal((await f.me(other.accessToken)).status, 200);
  });
}

test('native responses set no browser cookie and never expose password/hash or store plaintext tokens', async t => {
  const f = fixture(t);
  const response = await f.route('auth/token').POST(f.request('auth/token', { email: 'alice@example.invalid', password }));
  const body = await response.json();
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('pragma'), 'no-cache');
  assert.equal(body.customer.password_hash, undefined);
  assert.equal(JSON.stringify(body).includes(password), false);
  const stored = JSON.stringify(f.db.prepare('SELECT * FROM customer_app_tokens').all());
  assert.equal(stored.includes(body.accessToken), false);
  assert.equal(stored.includes(body.refreshToken), false);
  assert.ok(stored.includes(sha(body.accessToken)));
  assert.ok(stored.includes(sha(body.refreshToken)));
});

test('Web cookie login still works; cookie tokens and refresh tokens cannot be used as Bearer credentials', async t => {
  const f = fixture(t);
  const browser = await f.route('account/login').POST(f.request('account/login', { email: 'bob@example.invalid', password }));
  const cookie = browser.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.route('account/me').GET(f.request('account/me', undefined, { cookie }))).status, 200);
  const native = await f.login();
  const both = f.auth.customerFromRequest(f.request('account/me', undefined, { cookie, authorization: `Bearer ${native.accessToken}` }));
  assert.equal(both.id, 'alice');
  for (const authorization of ['Basic invalid', 'Bearer invalid', `Bearer ${cookie.split('=')[1]}`, `Bearer ${native.refreshToken}`]) {
    assert.equal(f.auth.customerFromRequest(f.request('account/me', undefined, { cookie, authorization })), null);
  }
  assert.equal(f.auth.adminFromRequest(f.request('account/me', undefined, { authorization: `Bearer ${native.accessToken}` })), null);
});

test('access expiry can be refreshed, while refresh expiry cannot extend the absolute session lifetime', async t => {
  const f = fixture(t), first = await f.login();
  f.db.prepare('UPDATE customer_app_tokens SET access_expires_at=0').run();
  assert.equal((await f.me(first.accessToken)).status, 401);
  const next = await (await f.refresh(first.refreshToken)).json();
  assert.equal((await f.me(next.accessToken)).status, 200);
  const expiry = f.db.prepare('SELECT expires_at FROM customer_app_sessions').get().expires_at;
  assert.equal(f.db.prepare('SELECT refresh_expires_at FROM customer_app_tokens WHERE used_at IS NULL').get().refresh_expires_at, expiry);
  f.db.prepare('UPDATE customer_app_sessions SET expires_at=0').run();
  assert.equal((await f.refresh(next.refreshToken)).status, 401);
});

test('refresh/logout require the refresh credential; revocation is idempotent and survives expired access', async t => {
  const f = fixture(t), first = await f.login();
  assert.equal((await f.refresh(first.accessToken)).status, 401);
  f.db.prepare('UPDATE customer_app_tokens SET access_expires_at=0').run();
  for (let i = 0; i < 2; i++) {
    const response = await f.route('auth/revoke').POST(f.request('auth/revoke', { refreshToken: first.refreshToken }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  }
  assert.equal((await f.refresh(first.refreshToken)).status, 401);
});

test('existing account logout revokes only the presented native device, preserving browser and other devices', async t => {
  const f = fixture(t), one = await f.login(), two = await f.login();
  const browser = f.auth.createCustomerSession('alice');
  const response = f.route('account/logout').POST(f.request('account/logout', {}, {
    authorization: `Bearer ${one.accessToken}`, cookie: `printine_customer_session=${browser.token}`,
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal((await f.me(one.accessToken)).status, 401);
  assert.equal((await f.refresh(one.refreshToken)).status, 401);
  assert.equal((await f.me(two.accessToken)).status, 200);
  assert.equal(f.auth.customerFromRequest(f.request('account/me', undefined, { cookie: `printine_customer_session=${browser.token}` })).id, 'alice');
});

test('password changes revoke every native and browser session', async t => {
  const f = fixture(t), one = await f.login(), two = await f.login();
  const browser = f.auth.createCustomerSession('alice');
  const response = await f.route('account/password').POST(f.request('account/password', {
    currentPassword: password, newPassword: 'another-private-password',
  }, { authorization: `Bearer ${one.accessToken}` }));
  assert.equal(response.status, 200);
  assert.equal((await f.me(two.accessToken)).status, 401);
  assert.equal((await f.refresh(two.refreshToken)).status, 401);
  assert.equal(f.auth.customerFromRequest(f.request('account/me', undefined, { cookie: `printine_customer_session=${browser.token}` })), null);
});

test('disabling a customer revokes credentials even after the account is re-enabled', async t => {
  const f = fixture(t), one = await f.login();
  const timestamp = Math.floor(Date.now() / 1000);
  const hash = f.load('lib/server/password.ts').hashPassword(password);
  f.db.prepare(`INSERT INTO admin_users(id,name,email,password_hash,role,created_at,updated_at) VALUES('owner','Owner','owner@example.invalid',?,'owner',?,?)`).run(hash, timestamp, timestamp);
  const admin = f.auth.createAdminSession('owner', false);
  const browser = f.auth.createCustomerSession('alice');
  const route = f.load('app/api/admin/customers/[id]/route.ts');
  for (const status of ['disabled', 'active']) {
    const response = await route.PATCH(f.request('admin/customers/alice', { status }, {
      cookie: `printine_admin_session=${admin.token}`,
    }, 'PATCH'), { params: Promise.resolve({ id: 'alice' }) });
    assert.equal(response.status, 200);
  }
  assert.equal((await f.me(one.accessToken)).status, 401);
  assert.equal((await f.refresh(one.refreshToken)).status, 401);
  assert.equal(f.auth.customerFromRequest(f.request('account/me', undefined, { cookie: `printine_customer_session=${browser.token}` })), null);
});

test('disabled accounts cannot login, use access tokens, or refresh', async t => {
  const f = fixture(t), one = await f.login();
  f.db.prepare("UPDATE customers SET status='disabled' WHERE id='alice'").run();
  assert.equal((await f.me(one.accessToken)).status, 401);
  assert.equal((await f.refresh(one.refreshToken)).status, 401);
  const response = await f.route('auth/token').POST(f.request('auth/token', { email: 'alice@example.invalid', password }));
  assert.equal(response.status, 401);
});

test('existing email lockout applies to the token endpoint and cannot be bypassed via Web login', async t => {
  const f = fixture(t);
  for (let i = 0; i < 5; i++) {
    const response = await f.route('auth/token').POST(f.request('auth/token', { email: 'alice@example.invalid', password: 'wrong' }));
    assert.equal(response.status, 401);
  }
  for (const path of ['auth/token', 'account/login']) {
    const response = await f.route(path).POST(f.request(path, { email: 'alice@example.invalid', password }));
    assert.equal(response.status, 401);
  }
});

test('mutation marker, Origin, content type and bounded JSON are validated', async t => {
  const f = fixture(t);
  for (const path of ['auth/token', 'auth/refresh', 'auth/revoke']) {
    for (const headers of [{ 'x-printine-request': '' }, { origin: 'https://attacker.invalid' }]) {
      assert.equal((await f.route(path).POST(f.request(path, {}, headers))).status, 403);
    }
    assert.equal((await f.route(path).POST(f.request(path, {}, { 'content-type': 'text/plain' }))).status, 400);
    assert.equal((await f.route(path).POST(f.request(path, { extra: 'x'.repeat(5000) }))).status, 400);
  }
});

test('refresh issuance failure rolls back consumption, so the same credential can retry', async t => {
  const f = fixture(t), one = await f.login();
  f.db.exec(`CREATE TRIGGER token_write_failure BEFORE INSERT ON customer_app_tokens BEGIN SELECT RAISE(ABORT,'simulated write failure'); END`);
  assert.throws(() => f.tokens.refreshAppSession(one.refreshToken), /simulated write failure/);
  assert.equal(f.db.prepare('SELECT used_at FROM customer_app_tokens').get().used_at, null);
  f.db.exec('DROP TRIGGER token_write_failure');
  assert.ok(f.tokens.refreshAppSession(one.refreshToken));
});

test('Bearer authentication works for existing address/cart reads and preserves ownership', async t => {
  const f = fixture(t), alice = await f.login(), bob = await f.login('bob@example.invalid');
  for (const path of ['account/addresses', 'account/cart']) {
    const response = await f.route(path).GET(f.request(path, undefined, { authorization: `Bearer ${alice.accessToken}` }));
    assert.equal(response.status, 200);
  }
  const response = await f.route('account/addresses').POST(f.request('account/addresses', {
    firstName: 'Alice', lastName: 'Buyer', phone: '1234567', country: 'US', address1: '10 Main St', address2: '', city: 'Portland', state: 'OR', postal: '97205',
  }, { authorization: `Bearer ${alice.accessToken}` }));
  assert.equal(response.status, 201);
  const address = (await response.json()).address;
  const edited = await f.route('account/addresses/[id]').PATCH(f.request('account/addresses/' + address.id, { city: 'Seattle' }, {
    authorization: `Bearer ${bob.accessToken}`,
  }, 'PATCH'), { params: Promise.resolve({ id: address.id }) });
  assert.equal(edited.status, 404);
});

test('invalid explicit Bearer cannot turn a checkout or private design request into a guest request', async t => {
  const f = fixture(t);
  const headers = { authorization: 'Bearer invalid', cookie: 'printine_customization_guest=' + 'x'.repeat(43) };
  const request = f.request('customizations', {}, headers);
  const drafts = f.load('lib/server/customization-drafts.ts');
  assert.equal(drafts.customizationOwner(request, true), null);
  assert.deepEqual(drafts.customizationOwners(request), []);
  assert.equal((await f.route('orders').POST(f.request('orders', {}, headers))).status, 401);
  const params = { params: Promise.resolve({ orderNo: 'missing', index: '0' }) };
  for (const path of ['orders/[orderNo]', 'orders/[orderNo]/items/[index]/preview']) {
    assert.equal((await f.route(path).GET(f.request('orders/missing', undefined, headers), params)).status, 401);
  }
});

test('an unknown refresh/revocation credential cannot revoke somebody else’s device', async t => {
  const f = fixture(t), valid = await f.login();
  const unknown = 'prt_' + 'x'.repeat(43);
  assert.equal((await f.refresh(unknown)).status, 401);
  assert.equal((await f.route('auth/revoke').POST(f.request('auth/revoke', { refreshToken: unknown }))).status, 200);
  assert.equal((await f.me(valid.accessToken)).status, 200);
  assert.equal((await f.refresh(valid.refreshToken)).status, 200);
});
