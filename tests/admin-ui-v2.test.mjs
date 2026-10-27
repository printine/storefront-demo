import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

const flush = () => new Promise(done => setImmediate(done));
function nodeText(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return React.Children.toArray(node.props?.children).map(nodeText).join("");
}
function findAll(node, predicate) {
  if (!node || typeof node !== "object") return [];
  return [...(predicate(node) ? [node] : []), ...React.Children.toArray(node.props?.children).flatMap(child => findAll(child, predicate))];
}
const hasClass = (node, name) => node.props?.className?.split(/\s+/).includes(name);
function compile(file, stubs) {
  const path = resolve(file), mod = new Module(path), require = createRequire(path);
  mod.require = id => Object.hasOwn(stubs, id) ? stubs[id] : require(id);
  mod._compile(ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText, path);
  return mod.exports;
}
function dashboardFixture(orders, { actor = { role: "owner" }, products = 17, project = value => value } = {}) {
  return compile("app/(admin)/admin/(protected)/dashboard/page.tsx", {
    "next/link": { __esModule: true, default: "a" },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "admin-session" }) }) },
    "next/navigation": { redirect: path => { throw Error(`REDIRECT:${path}`); } },
    "@/lib/catalog": { money: value => `$${value.toFixed(2)}` },
    "@/components/admin/ui": { Tag: "tag" },
    "@/components/admin/DashboardOperations": { DashboardOperations: "operations-panel" },
    "@/lib/server/auth": { ADMIN_COOKIE: "session", adminFromSessionToken: () => actor },
    "@/lib/server/db": { getDb: () => ({ prepare: () => ({ get: () => ({ total: products }) }) }) },
    "@/lib/server/demo-orders": { listDemoOrders: () => orders },
    "@/lib/server/admin-demo-data": { demoOrder: project },
  });
}
const order = (id, fulfillmentStatus, paymentStatus) => ({
  id, orderNo: `ORDER-${id}`, fulfillmentStatus, paymentStatus, date: "Oct 25, 2026",
  total: 12, address: { firstName: `Customer ${id}`, lastName: "Example" },
});

test("dashboard puts accurate operational metrics ahead of recent orders and fulfillment statuses", async () => {
  const orders = [order("1", "unfulfilled", "paid"), order("2", "in_progress", "pending"),
    order("3", "on_hold", "expired"), order("4", "partially_fulfilled", "not_required"),
    order("5", "fulfilled", "paid"), order("6", "delivered", "paid"), order("7", "cancelled", "expired")];
  const original = structuredClone(orders);
  const tree = await dashboardFixture(orders).default();
  const metrics = findAll(tree, node => hasClass(node, "metric"));
  assert.deepEqual(metrics.map(node => nodeText(findAll(node, child => child.type === "span")[0])),
    ["Total Orders", "Needs Fulfillment", "Paid Orders", "Catalog Products"]);
  assert.deepEqual(metrics.map(node => nodeText(findAll(node, child => child.type === "strong")[0])), ["7", "4", "3", "17"],
    "cancelled and completed orders must not need fulfillment");
  const sections = React.Children.toArray(tree.props.children);
  assert.ok(sections.findIndex(node => hasClass(node, "dashboard-metrics")) < sections.findIndex(node => hasClass(node, "dashboard-grid")));
  assert.equal(findAll(tree, node => hasClass(node, "dashboard-hero")).length, 0);
  assert.doesNotMatch(nodeText(tree), /Everything moving|Explore catalog|YOUR STORE TODAY/);
  assert.ok(findAll(tree, node => node.type === "h2" && nodeText(node) === "Recent Orders").length);
  assert.ok(findAll(tree, node => node.type === "h2" && nodeText(node) === "Fulfillment Status").length);
  const tbody = findAll(tree, node => node.type === "tbody")[0];
  const rows = findAll(tbody, node => node.type === "tr");
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map(node => findAll(node, child => child.type === "a")[0].props.href),
    orders.slice(0, 6).map(item => `/admin/orders/${item.id}`));
  assert.deepEqual(rows.map(node => nodeText(findAll(node, child => child.type === "td")[3])),
    ["Paid", "Pending", "Expired", "Not required", "Paid", "Paid"]);
  assert.match(nodeText(findAll(tree, node => hasClass(node, "pulse-rows"))[0]), /Partially fulfilled1\s*Fulfilled2\s*Cancelled1/);
  assert.deepEqual(orders, original, "dashboard presentation must not modify order records");
});

test("dashboard handles an empty store and preserves viewer privacy and authentication", async () => {
  const empty = await dashboardFixture([], { products: 0 }).default();
  assert.deepEqual(findAll(empty, node => hasClass(node, "metric")).map(node => nodeText(findAll(node, child => child.type === "strong")[0])), ["0", "0", "0", "0"]);
  const emptyRow = findAll(empty, node => hasClass(node, "empty-table"))[0];
  assert.equal(emptyRow.props.colSpan, 5);
  assert.equal(nodeText(emptyRow), "No orders yet.");
  assert.equal(findAll(empty, node => hasClass(node, "pulse-track"))[0].props["aria-label"], "0 of 0 fulfilled orders");
  let projections = 0;
  const viewer = await dashboardFixture([order("private", "unfulfilled", "paid")], { actor: { role: "viewer" }, project: value => {
    projections++; return { ...value, orderNo: "DEMO-1", address: { firstName: "Demo", lastName: "Customer" } };
  } }).default();
  assert.equal(projections, 1);
  assert.doesNotMatch(nodeText(viewer), /Customer private|ORDER-private/);
  await assert.rejects(() => dashboardFixture([], { actor: null }).default(), /REDIRECT:\/admin\/login/);
});

function shellFixture(t, { role = "owner", collapsed = false, pathname = "/admin/wallet", readOnly = false } = {}) {
  const previous = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
  const events = new Map(), timers = new Set(), stored = new Map();
  if (collapsed) stored.set("printine-admin-sidebar-collapsed", "1");
  const surface = {
    addEventListener(name, callback) { if (!events.has(name)) events.set(name, new Set()); events.get(name).add(callback); },
    removeEventListener(name, callback) { events.get(name)?.delete(callback); },
  };
  globalThis.window = { ...surface, setInterval(callback) { timers.add(callback); return callback; }, clearInterval(callback) { timers.delete(callback); } };
  globalThis.document = { ...surface, visibilityState: "visible" };
  globalThis.localStorage = { getItem: name => stored.get(name) ?? null, setItem: (name, value) => stored.set(name, value) };
  const cells = [], effects = [], requests = []; let cursor = 0;
  const router = { replace() { throw Error("Unexpected authentication redirect"); } };
  const hooks = { ...React,
    useState(initial) { const index = cursor++; if (!(index in cells)) cells[index] = typeof initial === "function" ? initial() : initial;
      return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }]; },
    useMemo(callback) { cursor++; return callback(); },
    useEffect(callback, deps) { const index = cursor++, previous = cells[index];
      if (!previous || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => {
        previous?.cleanup?.(); cells[index] = { deps, cleanup: callback() };
      }); },
  };
  const mod = compile("components/admin/AdminShell.tsx", {
    react: hooks,
    "next/navigation": { usePathname: () => pathname, useRouter: () => router },
    "next/link": { __esModule: true, default: "a" },
    "@/lib/admin/auth-client": { getSession: async () => ({ name: "Store Owner", role, readOnly }),
      adminRequest: async path => { requests.push(path); return { unfulfilled: 3 }; }, clearSession: async () => {} },
    "@/lib/admin/order-counts": { ORDER_COUNTS_UPDATED: "order-counts-updated" },
    "./SidebarWalletBalance": { SidebarWalletBalance: () => null },
    "./AdminAccess": { AdminOwnerContext: { Provider: "owner-provider" }, AdminReadOnlyContext: { Provider: "readonly-provider" }, AdminWriteContext: { Provider: "write-provider" }, DemoPrivateNotice: "private-notice" },
  });
  t.after(() => {
    for (const cell of cells) cell?.cleanup?.();
    Object.assign(globalThis, previous);
  });
  return {
    render() { cursor = 0; const tree = mod.AdminShell({ children: "Current page" }); effects.splice(0).forEach(effect => effect()); return tree; },
    navigate(next) { pathname = next; },
    emit(name, event) { for (const callback of events.get(name) ?? []) callback(event); },
    requests, stored, timers, events,
  };
}

test("wallet footer remains active and accessible when collapsed, while owner navigation and order counts survive", async t => {
  const f = shellFixture(t, { collapsed: true });
  f.render(); await flush(); f.render(); await flush(); let tree = f.render();
  const shell = findAll(tree, node => hasClass(node, "app-shell"))[0];
  assert.ok(hasClass(shell, "collapsed"));
  const footer = findAll(tree, node => hasClass(node, "side-bottom"))[0];
  const wallet = findAll(footer, node => node.props.href === "/admin/wallet")[0];
  assert.equal(wallet.props["aria-label"], "Printine Wallet");
  assert.equal(wallet.props.title, "Printine Wallet");
  assert.equal(wallet.props["aria-current"], "page");
  assert.ok(hasClass(wallet, "active"));
  assert.equal(findAll(tree, node => node.props.href === "/admin/users").length, 0);
  assert.equal(findAll(tree, node => node.type === "owner-provider")[0].props.value, true);
  const orders = findAll(tree, node => node.props.href === "/admin/orders")[0];
  assert.equal(orders.props["aria-label"], "Orders, 3 unfulfilled orders");
  assert.equal(nodeText(findAll(orders, node => hasClass(node, "nav-count"))[0]), "3");
  assert.deepEqual(f.requests, ["/orders/summary"]);
  const toggle = findAll(tree, node => node.props["aria-label"] === "Expand sidebar")[0];
  assert.equal(toggle.props["aria-expanded"], false);
  toggle.props.onClick(); tree = f.render();
  assert.equal(f.stored.get("printine-admin-sidebar-collapsed"), "0");
  assert.equal(findAll(tree, node => node.props["aria-label"] === "Collapse sidebar")[0].props["aria-expanded"], true);
  f.navigate("/admin/settings/users"); tree = f.render();
  assert.equal(findAll(tree, node => node.props.href === "/admin/settings")[0].props["aria-current"], "page");
  assert.equal(findAll(tree, node => node.props.href === "/admin/wallet")[0].props["aria-current"], undefined);
  assert.deepEqual(f.requests, ["/orders/summary"], "navigation must not introduce wallet or repeated order queries");
});

test("mobile navigation closes on Escape and wallet selection without granting non-owner user management", async t => {
  const f = shellFixture(t, { role: "admin", collapsed: true, pathname: "/admin/orders" });
  f.render(); await flush(); f.render(); await flush(); let tree = f.render();
  assert.equal(findAll(tree, node => node.props.href === "/admin/users").length, 0);
  assert.equal(findAll(tree, node => node.type === "write-provider")[0].props.value, true);
  const open = () => {
    findAll(tree, node => node.props["aria-label"] === "Open navigation")[0].props.onClick(); tree = f.render();
    assert.ok(hasClass(findAll(tree, node => hasClass(node, "app-shell"))[0], "mobile-open"));
    assert.equal(findAll(tree, node => hasClass(node, "backdrop")).length, 1);
  };
  open();
  f.emit("keydown", { key: "Enter" }); tree = f.render();
  assert.ok(hasClass(findAll(tree, node => hasClass(node, "app-shell"))[0], "mobile-open"));
  f.emit("keydown", { key: "Escape" }); tree = f.render();
  assert.ok(!hasClass(findAll(tree, node => hasClass(node, "app-shell"))[0], "mobile-open"));
  assert.equal(f.events.get("keydown").size, 0);
  assert.equal(findAll(tree, node => hasClass(node, "backdrop")).length, 0);
  open(); findAll(tree, node => node.props.href === "/admin/wallet")[0].props.onClick(); tree = f.render();
  assert.ok(!hasClass(findAll(tree, node => hasClass(node, "app-shell"))[0], "mobile-open"));
  assert.equal(f.events.get("keydown").size, 0);
});

test("read-only viewers keep their access boundary after navigating from the wallet", async t => {
  const f = shellFixture(t, { role: "viewer", readOnly: true });
  f.render(); await flush(); f.render(); await flush(); let tree = f.render();
  assert.equal(findAll(tree, node => node.type === "readonly-provider")[0].props.value, true);
  assert.equal(findAll(tree, node => node.type === "write-provider")[0].props.value, false);
  assert.ok(findAll(tree, node => node.props.href === "/admin/wallet").length);
  assert.equal(findAll(tree, node => node.props.href === "/admin/users").length, 0);
  f.navigate("/admin/settings/users"); tree = f.render();
  assert.equal(findAll(tree, node => node.type === "private-notice")[0].props.title, "Private merchant data");
  f.navigate("/admin/files"); tree = f.render();
  assert.equal(findAll(tree, node => node.type === "private-notice")[0].props.title, "Private merchant data");
  f.navigate("/admin/settings/printine"); tree = f.render();
  assert.equal(findAll(tree, node => node.type === "fieldset" && node.props.disabled)[0].props.children, "Current page");
});

test("Users lives in Settings for owners and stays hidden from other roles", () => {
  for (const isOwner of [true, false]) {
    const tree = compile("app/(admin)/admin/(protected)/settings/page.tsx", {
      "next/link": { __esModule: true, default: "a" },
      "@/components/admin/AdminAccess": { useAdminIsOwner: () => isOwner },
    }).default();
    assert.equal(findAll(tree, node => node.props.href === "/admin/settings/users").length, isOwner ? 1 : 0);
    assert.equal(findAll(tree, node => node.props.href === "/admin/users").length, 0);
    for (const href of ["payment-2fa", "authentication", "email", "email/templates", "email/logs", "pricing", "printine", "stripe", "shipping", "webhooks", "editor-colors", "google"]) assert.equal(findAll(tree, node => node.props.href === `/admin/settings/${href}`).length, 1);
  }
});

test("legacy Users links redirect to Settings and non-owners never mount user management", () => {
  assert.throws(() => compile("app/(admin)/admin/(protected)/users/page.tsx", {
    "next/navigation": { redirect: path => { throw Error(`REDIRECT:${path}`); } },
  }).default(), /REDIRECT:\/admin\/settings\/users/);
  const tree = compile("components/admin/UsersSettings.tsx", {
    "next/link": { __esModule: true, default: "a" },
    "./AdminAccess": { useAdminIsOwner: () => false },
    "@/lib/admin/auth-client": { adminRequest: () => { throw Error("Non-owners must not query user records"); } },
    "@/components/admin/ui": { Tag: "tag" },
  }).UsersSettings();
  assert.match(nodeText(tree), /Only store owners/);
  assert.equal(findAll(tree, node => typeof node.type === "function").length, 0);
  assert.equal(findAll(tree, node => node.props.href === "/admin/settings").length, 1);
});
