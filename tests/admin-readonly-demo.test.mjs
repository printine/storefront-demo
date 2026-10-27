import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server.js";
import ts from "typescript";

const privateMarker = "NEVER_EXPOSE_THIS_PRIVATE_VALUE";
const hash = value => createHash("sha256").update(value).digest("hex");
const verbs = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const publicAuth = new Set(["auth/login", "auth/logout", "auth/demo"]);
function routes(root = resolve("app/api/admin")) {
  return readdirSync(root, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? routes(resolve(root, entry.name)) : entry.name === "route.ts" ? [resolve(root, entry.name)] : []);
}

function fixture(t, extraMocks = {}) {
  const previous = { enabled: process.env.PRINTINE_ADMIN_DEMO_ENABLED, key: process.env.PRINTINE_ADMIN_DEMO_SECRET, fetch: globalThis.fetch };
  process.env.PRINTINE_ADMIN_DEMO_ENABLED = "true";
  process.env.PRINTINE_ADMIN_DEMO_SECRET = randomBytes(32).toString("hex");
  globalThis.fetch = () => { throw Error("Demo must not make an upstream request"); };
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8"));
  t.after(() => {
    db.close(); globalThis.fetch = previous.fetch;
    for (const [name, value] of [["PRINTINE_ADMIN_DEMO_ENABLED", previous.enabled], ["PRINTINE_ADMIN_DEMO_SECRET", previous.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  for (const role of ["owner", "staff"]) {
    db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,'active',1,1)").run(role, role, `${role}@example.invalid`, "unused", role);
    db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,1,?)").run(hash(role), role, Math.floor(Date.now() / 1000) + 3600);
  }
  db.prepare("INSERT INTO customers(id,first_name,last_name,email,phone,location,created_at,updated_at) VALUES('customer',?,?,?,?,?,1,1)").run(privateMarker, privateMarker, "private@example.com", "+15555551234", privateMarker);
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file).exports;
    const mod = new Module(file); modules.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (Object.hasOwn(extraMocks, id)) return extraMocks[id];
      if (!id.startsWith("@/") && !id.startsWith(".")) return require(id);
      const target = id.startsWith("@/") ? resolve(id.slice(2) + ".ts") : resolve(dirname(file), id + ".ts");
      if (target === resolve("lib/server/db.ts")) return { getDb: () => db, databasePath: () => ":memory:" };
      return load(target);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  const session = load(resolve("lib/server/admin-demo-session.ts"));
  const token = session.createAdminDemoSession().token;
  const request = (path, method = "GET", body, cookie = token) => new NextRequest(`https://shop.test/api/admin/${path}`, {
    method, headers: { cookie: `printine_admin_session=${cookie}`, origin: "https://shop.test", "x-printine-request": "1", "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { db, load, session, token, request };
}

test("demo sessions are signed, expire in one hour, reject tampering and can be disabled immediately", t => {
  const f = fixture(t), actor = f.session.readAdminDemoSession(f.token);
  assert.equal(actor.role, "viewer"); assert.equal(actor.id, "demo-visitor");
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM admin_sessions").get().n, 2, "demo must not create a database session");
  assert.equal(f.session.readAdminDemoSession(f.token.replace(/.$/, f.token.endsWith("A") ? "B" : "A")), null);
  assert.equal(f.session.readAdminDemoSession("demo.bad"), null);
  const now = Date.now;
  try { Date.now = () => now() + 3600001; assert.equal(f.session.readAdminDemoSession(f.token), null); }
  finally { Date.now = now; }
  process.env.PRINTINE_ADMIN_DEMO_ENABLED = "false";
  assert.equal(f.session.readAdminDemoSession(f.token), null);
  assert.throws(() => f.session.createAdminDemoSession(), /disabled/);
});

test("demo entry is opt-in, requires a same-origin mutation and never grants a real admin role", async t => {
  const f = fixture(t), route = f.load(resolve("app/api/admin/auth/demo/route.ts"));
  assert.equal(route.GET().headers.get("cache-control"), "no-store");
  const foreign = new NextRequest("https://shop.test/api/admin/auth/demo", { method: "POST", headers: { origin: "https://foreign.test", "x-printine-request": "1" } });
  assert.equal(route.POST(foreign).status, 403);
  const response = route.POST(f.request("auth/demo", "POST"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.readOnly, true);
  assert.match(response.headers.get("set-cookie"), /HttpOnly/i); assert.match(response.headers.get("set-cookie"), /Max-Age=3600/i);
  process.env.PRINTINE_ADMIN_DEMO_ENABLED = "false";
  assert.equal(route.POST(f.request("auth/demo", "POST")).status, 404);
});

test("unwrapped APIs cannot authenticate a demo token; approved reads do not leak authentication context", async t => {
  const f = fixture(t), auth = f.load(resolve("lib/server/auth.ts")), { adminRoute } = f.load(resolve("lib/server/admin-route.ts"));
  assert.equal(auth.adminFromRequest(f.request("products")), null);
  const approved = adminRoute(async request => {
    await Promise.resolve();
    return Response.json({ actor: auth.adminFromRequest(request) });
  });
  const [read, outside] = await Promise.all([approved(f.request("products")), Promise.resolve().then(() => auth.adminFromRequest(f.request("products")))]);
  assert.equal((await read.json()).actor.role, "viewer"); assert.equal(outside, null);
  assert.equal(auth.adminFromRequest(f.request("products")), null);
  assert.equal(auth.adminFromRequest(f.request("products", "GET", null, "owner")).role, "owner");
});

test("every admin data handler uses the central guard, and every actual write route rejects demo requests without changing SQLite", async t => {
  const f = fixture(t), before = f.db.prepare("SELECT total_changes() AS n").get().n;
  let checked = 0;
  for (const file of routes()) {
    const path = file.slice(resolve("app/api/admin").length + 1).replace(/\/route\.ts$/, "");
    if (publicAuth.has(path)) continue;
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (!statement.modifiers?.some(item => item.kind === ts.SyntaxKind.ExportKeyword)) continue;
      assert.ok(!ts.isFunctionDeclaration(statement) || !verbs.has(statement.name?.text), `${path}: unguarded function export`);
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        const method = declaration.name.getText(source); if (!verbs.has(method)) continue;
        assert.ok(ts.isCallExpression(declaration.initializer) && declaration.initializer.expression.getText(source) === "adminRoute", `${path} ${method}: missing guard`);
        if (["GET", "HEAD", "OPTIONS"].includes(method) || path === "catalog-products/search") continue;
        const route = f.load(file), concrete = path.replaceAll(/\[[^\]]+\]/g, "target");
        const response = await route[method](f.request(concrete, method, { action: "delete", enabled: false }), { params: Promise.resolve({ id: "target", index: "0", kind: "model", mediaId: "target" }) });
        assert.equal(response.status, 403, `${path} ${method}`);
        assert.equal((await response.json()).code, "ADMIN_DEMO_READ_ONLY", `${path} ${method}`); checked++;
      }
    }
  }
  assert.ok(checked > 45, `only ${checked} writes checked`);
  assert.equal(f.db.prepare("SELECT total_changes() AS n").get().n, before);
});

test("customer API masks data on the server and blocks raw email or phone search", async t => {
  const f = fixture(t), route = f.load(resolve("app/api/admin/customers/route.ts"));
  const response = await route.GET(f.request("customers")), text = await response.text();
  assert.equal(response.status, 200); assert.match(response.headers.get("cache-control"), /private.*no-store/);
  assert.doesNotMatch(text, /NEVER_EXPOSE|private@example|15555551234/);
  const customer = JSON.parse(text).customers[0];
  assert.equal(customer.firstName, "Customer"); assert.match(customer.email, /@example\.invalid$/); assert.equal(customer.lastLoginAt, null);
  assert.equal((await route.GET(f.request("customers?q=private%40example.com"))).status, 403);
  assert.match(await route.GET(f.request("customers", "GET", null, "owner")).text(), /NEVER_EXPOSE/);
});

test("the bounded POST catalog search stays available without mutating data", async t => {
  const f = fixture(t), route = f.load(resolve("app/api/admin/catalog-products/search/route.ts"));
  const before = f.db.prepare("SELECT total_changes() AS n").get().n;
  const response = await route.POST(f.request("catalog-products/search", "POST", { q: "", pageSize: 8 }));
  assert.equal(response.status, 200); assert.ok((await response.json()).items.length);
  assert.equal(f.db.prepare("SELECT total_changes() AS n").get().n, before);
});

test("the client blocks demo writes before fetch but keeps browsing and logout available", async t => {
  const f = fixture(t), client = f.load(resolve("lib/admin/auth-client.ts")), calls = [];
  globalThis.fetch = async (path, options) => { calls.push({ path, method: options.method }); return Response.json({ ok: true }); };
  client.setAdminReadOnlySession(true);
  await assert.rejects(client.adminRequest("/settings/google", { method: "PUT", body: "{}" }), /read-only/);
  assert.equal(calls.length, 0);
  await client.adminRequest("/products"); await client.adminRequest("/catalog-products/search", { method: "POST", body: "{}" });
  await client.clearSession();
  assert.deepEqual(calls.map(call => call.path), ["/api/admin/products", "/api/admin/catalog-products/search", "/api/admin/auth/logout"]);
  await client.adminRequest("/settings/google", { method: "PUT", body: "{}" });
  assert.equal(calls.length, 4, "ordinary admin behavior is restored after logout");
});

const order = () => ({ id: "order", orderNo: privateMarker, customerId: "customer", createdAt: 1, addressUpdatedAt: null, date: "Jan 1, 2026", email: "private@example.com",
  address: { id: privateMarker, firstName: privateMarker, lastName: privateMarker, phone: privateMarker, country: "US", address1: privateMarker, address2: privateMarker, city: privateMarker, state: privateMarker, postal: privateMarker },
  items: [{ title: "Public product", variant: "One size", quantity: 1, unitPrice: 15, previewLabel: privateMarker, previewUrl: privateMarker, snapshot: { text: privateMarker }, designSnapshot: { designReference: privateMarker }, newPrivateField: privateMarker }],
  subtotal: 15, shipping: 6, total: 21, shippingMethod: "Standard", status: "Order confirmed", fulfillmentStatus: "unfulfilled", paymentStatus: "not_required",
  tracking: privateMarker, tags: [privateMarker], printineFunding: [{ privateMarker }], timeline: [{ title: privateMarker, detail: privateMarker }], newPrivateField: privateMarker });

test("order projection drops all private fields, including future fields and personalized previews", t => {
  const f = fixture(t), data = f.load(resolve("lib/server/admin-demo-data.ts")), original = order(), projected = data.demoAdminOrder(original);
  assert.equal(projected.total, 21); assert.equal(projected.items[0].title, "Public product");
  assert.match(projected.orderNo, /^DEMO-/); assert.doesNotMatch(JSON.stringify(projected), /NEVER_EXPOSE|private@example|designReference|previewUrl|newPrivateField/);
  assert.equal(original.items[0].snapshot.text, privateMarker, "must not mutate actual orders");
});

test("sensitive configuration is projected, and private files, previews, upstream accounts and unknown reads never execute", async t => {
  const f = fixture(t), { adminRoute } = f.load(resolve("lib/server/admin-route.ts"));
  let calls = 0;
  const handler = adminRoute(() => { calls++; return Response.json({ connected: true, enabled: true, ready: true, appId: privateMarker, workspaceId: privateMarker,
    keySuffix: privateMarker, clientId: privateMarker, clientSecretHint: privateMarker, secretKeyHint: privateMarker, webhookSecretHint: privateMarker,
    newPrivateField: privateMarker, environment: "development", scopes: ["models:read"], apiBaseUrl: privateMarker,
    redirectUri: "https://shop.test/api/store/account/google/callback", webhookUrl: "https://shop.test/api/stripe/webhook" }); });
  for (const path of ["settings/google", "settings/stripe", "printine/connection"]) {
    const response = await handler(f.request(path)); assert.equal(response.status, 200); assert.doesNotMatch(await response.text(), /NEVER_EXPOSE/);
  }
  assert.equal(calls, 3);
  for (const path of ["files", "files/private", "catalog-images", "users", "printine/fulfillment", "printine/webhooks", "printine/catalog", "orders/id/printine", "orders/id/printine/changes", "orders/id/items/0/preview", "unreviewed-route"]) {
    assert.equal((await handler(f.request(path))).status, 403, path);
  }
  assert.equal(calls, 3);
});

test("server-rendered Orders and Dashboard pass only masked data, and order detail never reconciles private Printine history", async t => {
  const privateRead = () => { throw Error("Private detail read must not run in demo"); };
  const f = fixture(t, {
    "next/headers": { cookies: async () => ({ get: () => ({ value: f.token }) }) },
    "next/navigation": { redirect: privateRead, notFound: privateRead },
    "next/link": { __esModule: true, default: "a" },
    "@/components/admin/ui": { Tag: "span" },
    "./OrdersClient": { OrdersClient: "OrdersClient" },
    "@/components/admin/DashboardOperations": { DashboardOperations: "operations-panel" },
    "@/lib/server/demo-orders": { listDemoOrders: () => [order()], demoOrderClock: () => 1, getDemoOrderForAdmin: () => order(), getDemoOrderAdminNote: privateRead, listDemoOrderComments: privateRead },
    "@/lib/server/order-bulk": { listDemoOrdersForAdmin: () => [order()], getDemoOrderTags: privateRead },
    "@/lib/server/order-fulfillment": { getOrderFulfillment: () => ({ status: "unfulfilled", holds: [], tracking: [{ number: privateMarker, carrier: privateMarker }] }),
      listFulfillmentEvents: () => [{ id: "event", kind: "in_progress", actorName: privateMarker, title: privateMarker, detail: privateMarker, createdAt: 1 }] },
    "@/lib/server/fulfillment-orders": { listFulfillmentOrders: () => [{ id: "group", provider: "printine", status: "unfulfilled", appId: privateMarker, environment: "development", items: [{ index: 0, quantity: 1 }] }] },
    "@/lib/server/printine": { connectionStatus: privateRead },
    "@/lib/server/printine-fulfillment": { fulfillmentReceipt: privateRead },
    "@/lib/server/printine-change-events": { listPrintineChangeEvents: privateRead },
    ...Object.fromEntries(["OrderFulfillment", "OrderItems", "OrderNotes", "OrderTimeline", "ShippingAddressEditor", "PrintineFulfillment"].map(name => [`./${name}`, { __esModule: true, default: name }])),
  });
  for (const file of ["orders/page.tsx", "dashboard/page.tsx", "orders/[id]/page.tsx"]) {
    const page = f.load(resolve("app/(admin)/admin/(protected)", file));
    const element = await page.default({ params: Promise.resolve({ id: "order" }) });
    assert.doesNotMatch(JSON.stringify(element), /NEVER_EXPOSE|private@example|designReference/, file);
  }
});
