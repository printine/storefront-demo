import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

function compile(file, mocks = {}) {
  const path = resolve(file), mod = new Module(path), require = createRequire(path);
  mod.require = id => Object.hasOwn(mocks, id) ? mocks[id] : require(id);
  mod._compile(ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, path);
  return mod.exports;
}
const owner = { id: "owner", role: "owner", status: "active" };
const failure = status => Object.assign(new Error("upstream-private-diagnostic"), { status });
function fixture() {
  const wallet = compile("lib/admin/sidebar-wallet.ts");
  const state = {
    actor: { ...owner },
    connection: { connected: true, appId: "app", workspaceId: "workspace", environment: "development", keySuffix: "abcd" },
    account: { identity: { appId: "app", workspaceId: "workspace", environment: "development" }, refreshedAt: "2026-10-25T12:00:00Z", balance: { account_id: "account", account_name: "Private account name", environment: "development", currency: "CNY", balance_minor: 10000, reserved_minor: 2500, available_minor: 7500 } },
    calls: [], failures: {}, onRequest: null,
  };
  const request = async path => {
    state.calls.push(path);
    await state.onRequest?.(path);
    if (state.failures[path]) throw state.failures[path];
    if (path === "/me") return { user: structuredClone(state.actor) };
    if (path === "/printine/connection") return structuredClone(state.connection);
    if (path === "/printine/fulfillment?balanceOnly=1") return structuredClone(state.account);
    throw new Error("Unexpected request: " + path);
  };
  return { wallet, state, request, load: (session = owner, observe) => wallet.loadSidebarWalletBalance(session, request, observe) };
}

test("sidebar wallet never queries private APIs for staff, demo, disabled or missing identities", async () => {
  const f = fixture();
  for (const session of [null, { ...owner, id: "" }, { ...owner, role: "staff" }, { ...owner, role: "viewer" }, { ...owner, readOnly: true }, { ...owner, status: "disabled" }]) {
    assert.equal(f.wallet.canReadSidebarWallet(session), false);
    assert.equal(await f.load(session), null);
  }
  assert.deepEqual(f.state.calls, []);
  assert.equal(f.wallet.canReadSidebarWallet({ ...owner, role: "admin" }), true);
});

test("sidebar balance uses balance-only reads after session and connection verification", async () => {
  const f = fixture(), result = await f.load();
  assert.deepEqual(f.state.calls, ["/me", "/printine/connection", "/printine/fulfillment?balanceOnly=1"]);
  assert.equal(result.state, "ready"); assert.equal(result.environment, "development");
  assert.equal(result.snapshot.availableMinor, 7500); assert.equal(result.snapshot.currency, "CNY");
  assert.equal(result.snapshot.keySuffix, "abcd"); assert.equal(result.snapshot.accountId, "account");
  assert.ok(Object.isFrozen(result.snapshot));
  assert.equal(f.wallet.sidebarWalletCache("other-owner"), null);
  assert.doesNotMatch(JSON.stringify(result), /Private account name|upstream-private-diagnostic/);
});

test("temporary errors preserve only the explicit last-known balance and original timestamp", async () => {
  const f = fixture(), previous = (await f.load()).snapshot;
  f.state.failures["/printine/fulfillment?balanceOnly=1"] = failure(503);
  const stale = await f.load();
  assert.equal(stale.state, "stale"); assert.equal(stale.environment, "development");
  assert.deepEqual(stale.snapshot, previous); assert.equal(stale.snapshot.refreshedAt, "2026-10-25T12:00:00Z");
  assert.doesNotMatch(JSON.stringify(stale), /private-diagnostic/);
  delete f.state.failures["/printine/fulfillment?balanceOnly=1"];
  f.state.account.balance.available_minor = 7000; f.state.account.balance.reserved_minor = 3000;
  f.state.account.refreshedAt = "2026-10-25T12:01:00Z";
  const refreshed = await f.load(); assert.equal(refreshed.state, "ready"); assert.equal(refreshed.snapshot.availableMinor, 7000);
});

test("authentication failures and session changes erase remembered balances before further reads", async () => {
  for (const status of [401, 403, 409]) {
    const f = fixture(); await f.load(); f.state.failures["/printine/fulfillment?balanceOnly=1"] = failure(status);
    const result = await f.load(); assert.equal(result.state, "unavailable"); assert.equal(result.snapshot, null); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
  }
  for (const actor of [{ ...owner, role: "staff" }, { ...owner, id: "other" }, { ...owner, readOnly: true }]) {
    const f = fixture(); await f.load(); f.state.calls = []; f.state.actor = actor;
    assert.equal((await f.load()).snapshot, null);
    assert.deepEqual(f.state.calls, ["/me"]); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
  }
});

test("production, disconnected and changed App/workspace/key identities never reuse Sandbox funds", async () => {
  for (const environment of ["production", "live"]) {
    const f = fixture(); await f.load(); f.state.calls = []; f.state.connection.environment = environment;
    const result = await f.load(); assert.equal(result.state, "unsupported"); assert.equal(result.environment, environment); assert.equal(result.snapshot, null);
    assert.deepEqual(f.state.calls, ["/me", "/printine/connection"]);
    assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
  }
  for (const field of ["appId", "workspaceId", "keySuffix"]) {
    const f = fixture(); await f.load(); f.state.connection[field] = "changed";
    f.state.failures["/printine/fulfillment?balanceOnly=1"] = failure(503);
    const observations = [], result = await f.load(owner, (_, retained) => observations.push(retained));
    assert.equal(result.state, "unavailable"); assert.equal(result.snapshot, null); assert.deepEqual(observations, [null]);
  }
  const f = fixture(); await f.load(); f.state.connection.connected = false;
  assert.equal((await f.load()).state, "disconnected"); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
});

test("malformed balances and response-identity mismatches fail closed rather than displaying a stale amount", async () => {
  for (const modify of [s => { s.account = null; }, s => { s.account.balance = null; }, s => { s.account.refreshedAt = "invalid"; }, s => { s.account.identity.appId = "another-app"; }, s => { s.account.identity.workspaceId = "another-workspace"; }, s => { s.account.identity.environment = "production"; }, s => { s.account.balance.environment = "production"; }, s => { s.account.balance.available_minor = -1; }, s => { s.account.balance.available_minor = 1.1; }, s => { s.account.balance.available_minor = 7501; }, s => { s.account.balance.currency = "bad"; }]) {
    const f = fixture(); await f.load(); modify(f.state);
    const result = await f.load(); assert.equal(result.state, "unavailable"); assert.equal(result.snapshot, null); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
  }
  const f = fixture(); f.state.account.balance.available_minor = null; f.state.account.balance.reserved_minor = null;
  assert.equal((await f.load()).snapshot.availableMinor, null, "unknown available funds must not become a fabricated zero");
});

test("logout or key invalidation cancels an in-flight cache write and notifies active observers", async () => {
  const f = fixture(); let release;
  const waiting = new Promise(resolve => { release = resolve; });
  f.state.onRequest = path => path.includes("fulfillment") ? waiting : null;
  const events = [], unsubscribe = f.wallet.subscribeSidebarWallet(event => events.push(event));
  const loading = f.load(); await new Promise(resolve => setImmediate(resolve));
  f.wallet.invalidateSidebarWalletBalance(); release();
  assert.equal(await loading, null); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
  assert.deepEqual(events, ["clear"]); unsubscribe();
});

test("account or permission changes clear the memory cache, and browser storage is never used", async t => {
  const previous = globalThis.window;
  t.after(() => { globalThis.window = previous; });
  globalThis.window = { localStorage: { getItem() { throw Error("Financial cache may not read localStorage"); }, setItem() { throw Error("Financial cache may not write localStorage"); } } };
  const f = fixture(); await f.load();
  f.wallet.clearSidebarWalletForSession({ ...owner, id: "other" }); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
  await f.load(); f.wallet.clearSidebarWalletForSession({ ...owner, role: "staff" }); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
});

test("cross-tab invalidations carry no financial data and unavailable channels do not block logout", async t => {
  const previous = globalThis.window, messages = [], instances = [];
  t.after(() => { globalThis.window = previous; });
  globalThis.window = { BroadcastChannel: class { constructor() { instances.push(this); } postMessage(value) { messages.push(value); } } };
  const f = fixture(); await f.load(); const events = []; f.wallet.subscribeSidebarWallet(kind => events.push(kind));
  f.wallet.refreshSidebarWalletBalance(); f.wallet.invalidateSidebarWalletBalance();
  assert.deepEqual(messages, ["refresh", "clear"]);
  await f.load(); instances[0].onmessage({ data: "clear" }); assert.equal(f.wallet.sidebarWalletCache(owner.id), null);
  assert.deepEqual(events, ["refresh", "clear", "clear"]);
  globalThis.window = { BroadcastChannel: class { constructor() { throw Error("Not available in this browser context"); } } };
  assert.doesNotThrow(() => fixture().wallet.invalidateSidebarWalletBalance());
});

test("the rendered footer hides private balance content for every restricted session", () => {
  const wallet = fixture().wallet, formats = compile("lib/printine-wallet.ts"); let calls = 0;
  const { SidebarWalletBalance } = compile("components/admin/SidebarWalletBalance.tsx", {
    "@/lib/admin/auth-client": { adminRequest() { calls++; throw Error("Unexpected private query"); } },
    "@/lib/admin/sidebar-wallet": wallet,
    "@/lib/printine-wallet": formats,
    "./SidebarWalletBalance.module.css": { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) },
  });
  for (const session of [null, { ...owner, role: "staff" }, { ...owner, role: "viewer", readOnly: true }, { ...owner, status: "disabled" }]) {
    assert.equal(renderToStaticMarkup(React.createElement(SidebarWalletBalance, { session })), "");
  }
  assert.match(renderToStaticMarkup(React.createElement(SidebarWalletBalance, { session: owner })), /Loading balance/);
  assert.equal(calls, 0);
});
