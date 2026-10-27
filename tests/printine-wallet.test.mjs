import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function compile(source, dependencies = {}) {
  const mod = { exports: {} };
  const body = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("module", "exports", ...Object.keys(dependencies), body)(mod, mod.exports, ...Object.values(dependencies));
  return mod.exports;
}
const wallet = compile(readFileSync("lib/printine-wallet.ts", "utf8"));
const transaction = (values = {}) => ({ id: "tx-1", type: "fulfillment_charge", description: "订单扣费", amount_minor: -1234, currency: "USD", balance_after_minor: 8766, external_order_id: "SHOP-001", created_at: "2026-10-25 12:30:00", ...values });
const project = (items, page = 1) => wallet.walletTransactionPage({ items, page, size: 30 }, page);

test("transaction projection provides English descriptions without changing source records or minor units", () => {
  const original = transaction({ description: "客户私有中文描述", private_secret: "private-value" });
  const before = structuredClone(original);
  const [item] = project([original]).items;
  assert.equal(item.description, "Order fulfillment charge · Order SHOP-001");
  assert.equal(item.type, "fulfillment_charge");
  assert.equal(item.amount_minor, -1234);
  assert.equal(item.balance_after_minor, 8766);
  assert.equal(item.currency, "USD");
  assert.deepEqual(original, before);
  assert.doesNotMatch(JSON.stringify(item), /客户|private-value|private_secret/);
});

test("known types have English labels and unknown types/order references receive a safe fallback", () => {
  for (const type of Object.keys(wallet.WALLET_TRANSACTION_TYPES)) {
    const [item] = project([transaction({ type })]).items;
    assert.match(item.description, /^[\x20-\x7e·]+$/);
    assert.equal(item.type, type);
  }
  for (const type of ["新类型", "constructor", "__proto__", null]) {
    const [item] = project([transaction({ type, external_order_id: "订单-1" })]).items;
    assert.equal(item.type, "other");
    assert.equal(item.description, "Account transaction");
  }
});

test("pagination follows the upstream fixed-size contract and never wraps after the maximum page", () => {
  const rows = Array.from({ length: 30 }, (_, i) => transaction({ id: `tx-${i}` }));
  assert.equal(project(rows, 2).hasMore, true);
  assert.equal(project(rows.slice(0, 29), 2).hasMore, false);
  assert.equal(project([], 3).hasMore, false);
  const last = project(rows, 10000);
  assert.equal(last.hasMore, false);
  assert.equal(last.limitReached, true);
  assert.throws(() => wallet.walletTransactionPage({ items: rows, page: 1, size: 30 }, 2), /invalid transaction page/);
  assert.throws(() => wallet.walletTransactionPage({ items: rows, page: 1, size: 100 }, 1), /invalid transaction page/);
});

test("invalid financial responses fail closed and absent historical balance stays unknown", () => {
  for (const values of [{ amount_minor: 1.5 }, { amount_minor: Number.MAX_SAFE_INTEGER + 1 }, { currency: "bad" }, { balance_after_minor: 0.1 }, { created_at: "invalid" }, { id: "" }]) assert.throws(() => project([transaction(values)]), /invalid transaction/);
  assert.equal(project([transaction({ balance_after_minor: undefined })]).items[0].balance_after_minor, null);
  assert.equal(wallet.formatWalletMinor(null, "USD"), "Unavailable");
  assert.equal(wallet.formatWalletMinor(1234, "USD"), "$12.34");
  assert.equal(wallet.formatWalletMinor(1234, "JPY"), "¥1,234");
  assert.match(wallet.formatWalletMinor(1234, "KWD"), /1\.234/);
});

test("date/type filters use inclusive UTC dates across progressively loaded upstream pages", () => {
  const first = project([transaction({ id: "first", created_at: "2026-10-25 00:00:00" })]).items;
  const older = project([transaction({ id: "second", type: "refund", created_at: "2026-10-24 23:59:59" }), transaction({ id: "third", type: "refund", created_at: "2026-10-23 10:00:00" })]).items;
  const filters = { from: "2026-10-24", to: "2026-10-25", type: "refund" };
  assert.deepEqual(wallet.filterWalletTransactions(first, filters), []);
  const loaded = wallet.mergeWalletTransactions(first, [first[0], ...older, older[0]]);
  assert.equal(loaded.length, 3);
  assert.deepEqual(wallet.filterWalletTransactions(loaded, filters).map(row => row.id), ["second"]);
  assert.deepEqual(wallet.filterWalletTransactions(loaded, { ...filters, type: "" }).map(row => row.id), ["first", "second"]);
  assert.deepEqual(wallet.filterWalletTransactions(loaded, { from: "2026-10-26", to: "2026-10-23", type: "" }), []);
});

test("filtered pagination does not use the upstream page count and clamps after filter changes", () => {
  const rows = Array.from({ length: 35 }, (_, i) => transaction({ id: `tx-${i}` }));
  const second = wallet.paginateWalletTransactions(rows, 2);
  assert.equal(second.items.length, 15);
  assert.equal(second.items[0].id, "tx-15");
  assert.equal(second.pages, 3);
  assert.equal(wallet.paginateWalletTransactions(rows.slice(0, 2), 3).page, 1);
  assert.equal(wallet.paginateWalletTransactions([], 1).pages, 1);
});

test("environment labels distinguish the connected Sandbox and Production keys", () => {
  assert.equal(wallet.walletEnvironmentLabel("development"), "Sandbox");
  assert.equal(wallet.walletEnvironmentLabel("live"), "Production");
  assert.equal(wallet.walletEnvironmentLabel("production"), "Production");
  assert.equal(wallet.walletEnvironmentLabel(), "Not connected");
});

function accountFixture() {
  const source = readFileSync("lib/server/printine-fulfillment.ts", "utf8");
  const functionSource = source.slice(source.indexOf("export async function fulfillmentAccount("), source.indexOf("function payloadForOrder("));
  const balance = { account_id: "sandbox-account", account_name: "Sandbox", environment: "development", balance_minor: 10000, reserved_minor: 2000, available_minor: 8000, currency: "USD", version: 1, updated_at: "2026-10-25 12:30:00" };
  const state = { connection: { connected: true, keySuffix: "key-1", appId: "app-1", workspaceId: "workspace-1", environment: "development", scopes: ["fulfillment:balance:read", "fulfillment:transactions:read"] }, calls: [], failTransactions: false, balance, page: 3 };
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const functions = compile(functionSource, {
    PrintineApiError,
    walletTransactionPage: wallet.walletTransactionPage,
    verifySavedConnection: async () => ({ ...state.connection, scopes: [...state.connection.scopes] }),
    connectionStatus: () => state.connection,
    webhookStatus: () => ({ configured: false, path: "/api/printine/webhook" }),
    printineRequest: async path => {
      state.calls.push(path);
      state.onRequest?.(path);
      if (path.includes("transactions")) {
        if (state.failTransactions) throw new Error("secret中文 upstream detail");
        return Response.json({ data: { items: [transaction()], page: state.page, size: 30 } });
      }
      return Response.json({ data: state.balance });
    },
  });
  return { state, ...functions };
}

test("wallet reads preserve App/environment authorization and forward only the validated upstream page", async () => {
  const { state, fulfillmentAccount } = accountFixture();
  const result = await fulfillmentAccount(3);
  assert.deepEqual(state.calls, ["/v1/fulfillment/balance", "/v1/fulfillment/transactions?page=3"]);
  assert.deepEqual(result.identity, { appId: "app-1", workspaceId: "workspace-1", environment: "development" });
  assert.ok(Number.isFinite(Date.parse(result.refreshedAt)));
  assert.equal(result.balance.available_minor, 8000);
  assert.equal(result.transactions.items[0].amount_minor, -1234);
  assert.doesNotMatch(JSON.stringify(result), /订单扣费/);
  for (const page of [0, -1, 1.5, 10001, NaN]) await assert.rejects(fulfillmentAccount(page), error => error.status === 400);
});

test("Production, missing balance scope, and mismatched balance environment cannot read Sandbox data", async () => {
  const { state, fulfillmentAccount } = accountFixture();
  state.connection.environment = "live";
  await assert.rejects(fulfillmentAccount(), error => error.status === 403);
  assert.deepEqual(state.calls, []);
  state.connection.environment = "development"; state.connection.scopes = [];
  await assert.rejects(fulfillmentAccount(), error => error.status === 403);
  assert.deepEqual(state.calls, []);
  state.connection.scopes = ["fulfillment:balance:read"]; state.balance.environment = "live";
  await assert.rejects(fulfillmentAccount(), error => error.status === 502);
  assert.deepEqual(state.calls, ["/v1/fulfillment/balance"]);
});

test("missing transaction scope and transaction failures preserve the valid balance without leaking raw errors", async () => {
  const { state, fulfillmentAccount } = accountFixture();
  state.connection.scopes = ["fulfillment:balance:read"];
  const limited = await fulfillmentAccount();
  assert.equal(limited.transactions, null);
  assert.equal(limited.balance.balance_minor, 10000);
  assert.equal(state.calls.length, 1);
  state.connection.scopes.push("fulfillment:transactions:read"); state.failTransactions = true;
  const failed = await fulfillmentAccount();
  assert.equal(failed.transactions, null);
  assert.match(failed.transactionsError, /try refreshing/);
  assert.doesNotMatch(failed.transactionsError, /secret|中文/);
  assert.equal(failed.balance.available_minor, 8000);
});

test("wallet API enforces existing roles and validates pagination before any account call", async () => {
  const source = readFileSync("app/api/admin/printine/fulfillment/route.ts", "utf8").replace(/^import .*;\n/gm, "");
  const calls = [];
  let actor = { role: "owner" };
  class PrintineApiError extends Error {}
  const api = compile(source, {
    adminRoute: handler => handler,
    adminFromRequest: () => actor,
    bodyObject: async () => ({}), validMutation: () => true,
    error: (message, status = 400) => Response.json({ error: message }, { status }),
    json: value => Response.json(value),
    fulfillmentAccount: async page => { calls.push(page); return { page }; },
    saveWebhookSecret: () => ({}), PrintineApiError,
  });
  const request = value => ({ nextUrl: new URL(`https://shop.test/api/admin/printine/fulfillment${value}`) });
  assert.equal((await api.GET(request("?page=5"))).status, 200);
  assert.deepEqual(calls, [5]);
  for (const value of ["0", "-1", "1.5", "10001", "1%26account=private", "Infinity"]) assert.equal((await api.GET(request(`?page=${value}`))).status, 400);
  assert.deepEqual(calls, [5]);
  actor = { role: "staff" };
  assert.equal((await api.GET(request("?page=1"))).status, 403);
  actor = null;
  assert.equal((await api.GET(request("?page=1"))).status, 401);
  assert.deepEqual(calls, [5]);
});


test("a connection or key swap during wallet reads rejects the entire response before mixed data can reach the browser", async () => {
  for (const phase of ["balance", "transactions"]) {
    for (const change of [{ appId: "app-2" }, { workspaceId: "workspace-2" }, { environment: "live" }, { keySuffix: "key-2" }, { connected: false }, { scopes: ["models:read"] }]) {
      const { state, fulfillmentAccount } = accountFixture();
      state.onRequest = path => { if (path.includes(phase)) state.connection = { ...state.connection, ...change }; };
      await assert.rejects(fulfillmentAccount(3), error => error.status === 409 && /connection changed/.test(error.message));
    }
  }
});

test("sidebar balance-only reads skip transaction history and retain identity/swap validation", async () => {
  const { state, fulfillmentAccount } = accountFixture();
  const result = await fulfillmentAccount(1, { balanceOnly: true });
  assert.deepEqual(state.calls, ["/v1/fulfillment/balance"]);
  assert.equal(result.transactions, null);
  assert.equal(result.balance.available_minor, 8000);
  assert.equal(result.identity.environment, "development");
  state.onRequest = () => { state.connection.keySuffix = "new-key"; };
  await assert.rejects(fulfillmentAccount(1, { balanceOnly: true }), error => error.status === 409);
});

test("wallet HTTP balanceOnly accepts only 1 and forwards it without account selectors", async () => {
  const source = readFileSync("app/api/admin/printine/fulfillment/route.ts", "utf8").replace(/^import .*;\n/gm, "");
  const calls = [];
  const api = compile(source, {
    adminRoute: handler => handler, adminFromRequest: () => ({ role: "owner" }),
    bodyObject: async () => ({}), validMutation: () => true,
    error: (message, status = 400) => Response.json({ error: message }, { status }), json: value => Response.json(value),
    fulfillmentAccount: async (...args) => { calls.push(args); return {}; }, saveWebhookSecret: () => ({}), PrintineApiError: class extends Error {},
  });
  const request = query => ({ nextUrl: new URL(`https://shop.test/api/admin/printine/fulfillment${query}`) });
  assert.equal((await api.GET(request("?balanceOnly=1"))).status, 200);
  assert.deepEqual(calls, [[1, { balanceOnly: true }]]);
  for (const query of ["?balanceOnly=0", "?balanceOnly=true", "?balanceOnly=production"]) assert.equal((await api.GET(request(query))).status, 400);
  assert.equal(calls.length, 1);
});
