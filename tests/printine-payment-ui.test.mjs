import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";
import { includedQuote, unifiedQuote } from "./helpers/fulfillment-quote.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
function text(node) { if (node == null || typeof node === "boolean") return ""; if (typeof node !== "object") return String(node); return React.Children.toArray(node.props?.children).map(text).join(""); }
function findAll(node, predicate) {
  if (!node || typeof node !== "object") return [];
  return [...(predicate(node) ? [node] : []), ...React.Children.toArray(node.props?.children).flatMap(child => findAll(child, predicate))];
}
function fixture(file, api, extra = {}) {
  const cells = [], effects = []; let cursor = 0;
  const router = { refreshes: 0, refresh() { router.refreshes++; } };
  const state = { counts: 0 };
  const memo = (fn, deps) => { const index = cursor++, previous = cells[index]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) cells[index] = { deps, value: fn() }; return cells[index].value; };
  const hooks = { ...React,
    useState(initial) { const index = cursor++; if (!(index in cells)) cells[index] = typeof initial === "function" ? initial() : initial; return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }]; },
    useRef(initial) { const index = cursor++; return cells[index] ??= { current: initial }; },
    useMemo: memo, useCallback: (fn, deps) => memo(() => fn, deps),
    useEffect(callback, deps) { const index = cursor++, previous = cells[index]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => { previous?.cleanup?.(); cells[index] = { deps, cleanup: callback() }; }); },
  };
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const mod = new Module(path); cache.set(path, mod); const require = createRequire(path);
    mod.require = id => {
      if (id === "react") return hooks;
      if (id === "next/navigation") return { useRouter: () => router };
      if (id === "next/link") return { __esModule: true, default: "a" };
      if (id.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) };
      if (id === "@/lib/admin/auth-client") return { adminRequest: api };
      if (id === "@/components/admin/AdminAccess") return { useAdminReadOnly: () => extra.readOnly === true };
      if (id === "@/lib/admin/order-counts") return { notifyOrderCountsChanged: () => { state.counts++; } };
      if (id === "@/components/admin/PrintinePaymentDialog") return { __esModule: true, default: "PaymentDialog" };
      if (id === "@/components/admin/PrintineOrderChanges" || id === "./OrderListPeek") return { __esModule: true, default: "OtherPanel" };
      if (id.startsWith("@/")) return load(resolve(id.slice(2) + ".ts"));
      return require(id);
    };
    mod._compile(ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, path);
    return mod.exports;
  }
  const exported = load(resolve(file));
  return { state, router,
    render(props) { cursor = 0; const tree = (exported.default ?? exported.OrdersClient)({ ...extra, ...props }); effects.splice(0).forEach(effect => effect()); return tree; },
    cleanup() { for (const cell of cells) cell?.cleanup?.(); },
  };
}
const quote = (currency, unit, shipping, quantity = 1, other = 0) => ({ quote_id: "quote", quote_version: 1, currency, amount_minor: unit * quantity + shipping + other,
  shipping_minor: shipping, other_minor: other, items: [{ item_id: "line", quantity, unit_amount_minor: unit }] });
const reviews = [
  { orderId: "one", orderNo: "ONE", fulfillmentOrderId: "fo-one", reference: "ONE-P1", intentId: "pay-one", quote: quote("CNY", 5000, 1000, 2, 200) },
  { orderId: "two", orderNo: "TWO", fulfillmentOrderId: "fo-two", reference: "TWO-P1", intentId: "pay-two", quote: quote("USD", 2000, 500) },
  { orderId: "three", orderNo: "THREE", fulfillmentOrderId: "fo-three", reference: "THREE-P1", intentId: "pay-three", quote: quote("CNY", 1000, 300) },
  { orderId: "old", orderNo: "OLD", fulfillmentOrderId: "fo-old", reference: "OLD-P1", error: "This historical order uses automatic funding and cannot be paid again." },
];

test("v2 review displays FC CNY fee components and CNY included unknowns without double counting; only confirmation accepts", async t => {
  const requests = [], q = includedQuote();
  const f = fixture("components/admin/PrintinePaymentDialog.tsx", async (_path, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    if (body.action === "review") return { items: [{ ...reviews[0], quote: q }] };
    return { intentId: "pay-one", state: "succeeded" };
  }); t.after(f.cleanup);
  const props = { orderIds: ["one"], onClose() {} };
  f.render(props); await flush(); let tree = f.render(props);
  assert.match(text(tree), /Products/); assert.match(text(tree), /Customs duty prepaid/); assert.match(text(tree), /Customs handling prepaid/);
  assert.match(text(tree), /125\.00/); assert.match(text(tree), /Included · amount not calculated/); assert.match(text(tree), /VAT and IOSS filing are excluded/);
  assert.match(text(tree), /Valid until/); assert.doesNotMatch(text(tree), /Other charges|\$17\.94/);
  assert.deepEqual(requests.map(r => r.action), ["review"]);
  findAll(tree, node => node.type === "button" && text(node).startsWith("Confirm pay"))[0].props.onClick(); await flush();
  assert.deepEqual(requests.at(-1), { action: "pay", intentId: "pay-one", acceptedQuote: true });
});
test("FC prepaid fixture renders CNY product, shipping, duty and handling amounts without USD settlement", async t => {
  const f = fixture("components/admin/PrintinePaymentDialog.tsx", async () => ({ items: [{ ...reviews[0], quote: unifiedQuote() }] })); t.after(f.cleanup);
  const props = { orderIds: ["one"], onClose() {} };
  f.render(props); await flush(); const content = text(f.render(props));
  for (const amount of ["100.00", "25.00", "9.00", "3.60", "137.60"]) assert.ok(content.includes(amount), amount);
  assert.match(content, /Fulfillment and tax amounts in CNY/); assert.doesNotMatch(content, /USD|exchange rate|19\.70|Other charges/);
});
test("v2 failures expose reloading for a new quote and require confirmation again", async t => {
  const requests = []; let reviewsLoaded = 0;
  const f = fixture("components/admin/PrintinePaymentDialog.tsx", async (_path, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    if (body.action === "review") return { items: [{ ...reviews[0], intentId: `pay-${++reviewsLoaded}`, quote: unifiedQuote() }] };
    return { intentId: body.intentId, state: "failed", error: "The fulfillment quote expired or changed. Reload it and confirm the new quote." };
  }); t.after(f.cleanup);
  const props = { orderIds: ["one"], onClose() {} };
  f.render(props); await flush(); let tree = f.render(props);
  findAll(tree, n => n.type === "button" && text(n).startsWith("Confirm pay"))[0].props.onClick(); await flush(); tree = f.render(props);
  findAll(tree, n => n.type === "button" && text(n) === "Reload quotes for confirmation")[0].props.onClick(); await flush(); tree = f.render(props);
  assert.equal(requests.filter(r => r.action === "pay").length, 1);
  findAll(tree, n => n.type === "button" && text(n).startsWith("Confirm pay"))[0].props.onClick(); await flush();
  assert.deepEqual(requests.filter(r => r.action === "pay").map(r => r.intentId), ["pay-1", "pay-2"]);
});

test("review never pays automatically; confirmation uses two workers and partial failures retry their original intents", async t => {
  const requests = [], waits = [];
  const f = fixture("components/admin/PrintinePaymentDialog.tsx", async (_path, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    if (body.action === "review") return { items: reviews };
    const wait = deferred(); waits.push(wait); return wait.promise;
  });
  t.after(f.cleanup);
  let closed = 0, paid = 0;
  const props = { orderIds: ["one", "two", "three", "old"], onClose: () => { closed++; }, onPaid: () => { paid++; } };
  let tree = f.render(props);
  assert.match(text(tree), /Loading current Printine quotes/);
  assert.deepEqual(requests.map(request => request.action), ["review"]);
  await flush(); tree = f.render(props);
  assert.match(text(tree), /125\.00/); assert.match(text(tree), /25\.00/);
  assert.match(text(tree), /Other charges/); assert.match(text(tree), /automatic funding and cannot be paid again/);
  const confirm = findAll(tree, node => node.type === "button" && text(node).startsWith("Confirm pay"))[0];
  confirm.props.onClick(); confirm.props.onClick();
  assert.deepEqual(requests.filter(request => request.action === "pay").map(request => request.intentId), ["pay-one", "pay-two"]);
  tree = f.render(props);
  const cancel = findAll(tree, node => node.type === "button" && text(node) === "Cancel")[0];
  assert.equal(cancel.props.disabled, true);
  tree.props.onCancel({ preventDefault() {} }); assert.equal(closed, 0);
  waits[0].resolve({ intentId: "pay-one", state: "succeeded" }); await flush();
  assert.equal(waits.length, 3, "third payment starts only after a worker settles");
  waits[1].resolve({ intentId: "pay-two", state: "unknown", error: "Payment outcome uncertain" });
  waits[2].resolve({ intentId: "pay-three", state: "failed", error: "Quote changed" }); await flush();
  tree = f.render(props);
  assert.match(text(tree), /3 of 3 processed · 1 paid/);
  assert.match(text(tree), /Payment not confirmed/); assert.match(text(tree), /Quote changed/);
  assert.equal(paid, 1); assert.equal(f.router.refreshes, 1); assert.equal(f.state.counts, 1);
  const retry = findAll(tree, node => node.type === "button" && text(node) === "Retry same payment to reconcile")[0];
  retry.props.onClick();
  assert.deepEqual(requests.at(-1), { action: "pay", intentId: "pay-two" });
  assert.equal(requests.filter(request => request.action === "review").length, 1);
  assert.equal(requests.filter(request => request.intentId === "pay-one").length, 1);
  waits[3].resolve({ intentId: "pay-two", state: "succeeded" }); await flush();
  tree = f.render(props); assert.match(text(tree), /3 of 3 processed · 2 paid/);
  findAll(tree, node => node.type === "button" && text(node) === "Done")[0].props.onClick(); assert.equal(closed, 1);
});

test("quote loading can retry and an uncertain transport failure preserves the reviewed request", async t => {
  const requests = []; let first = true;
  const f = fixture("components/admin/PrintinePaymentDialog.tsx", async (_path, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    if (body.action === "review") { if (first) { first = false; throw Error("Quote service unavailable"); } return { items: [reviews[0]] }; }
    throw Error("Network interrupted");
  }); t.after(f.cleanup);
  const props = { orderIds: ["one"], fulfillmentOrderId: "fo-one", onClose() {} };
  f.render(props); await flush(); let tree = f.render(props);
  assert.match(text(tree), /Quote service unavailable/);
  const [reload] = findAll(tree, node => node.type === "button" && text(node) === "Reload quotes");
  assert.ok(reload, "Failed quote review should offer reload");
  reload.props.onClick(); await flush(); tree = f.render(props);
  assert.equal(requests.length, 2); assert.ok(requests.every(request => request.action === "review" && request.fulfillmentOrderId === "fo-one"));
  findAll(tree, node => node.type === "button" && text(node).startsWith("Confirm pay"))[0].props.onClick(); await flush(); tree = f.render(props);
  assert.match(text(tree), /Payment not confirmed/);
  findAll(tree, node => node.type === "button" && text(node) === "Retry same payment to reconcile")[0].props.onClick(); await flush();
  assert.deepEqual(requests.slice(2), [{ action: "pay", intentId: "pay-one" }, { action: "pay", intentId: "pay-one" }]);
});

test("closing an unknown payment and reopening requires explicit resume of the original reviewed intent", async () => {
  const requests = []; let unknown = false, closed = 0;
  const api = async (_path, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    if (body.action === "review") return { items: [{ ...reviews[0], ...(unknown ? { resume: true } : {}) }] };
    if (!unknown) { unknown = true; throw Error("Payment was sent but its response was lost"); }
    return { intentId: reviews[0].intentId, state: "succeeded" };
  };
  const props = { orderIds: ["one"], onClose: () => { closed++; } };
  const first = fixture("components/admin/PrintinePaymentDialog.tsx", api);
  first.render(props); await flush(); let tree = first.render(props);
  findAll(tree, node => node.type === "button" && text(node).startsWith("Confirm pay"))[0].props.onClick(); await flush();
  tree = first.render(props);
  findAll(tree, node => node.type === "button" && text(node) === "Done")[0].props.onClick(); first.cleanup(); assert.equal(closed, 1);
  const reopened = fixture("components/admin/PrintinePaymentDialog.tsx", api);
  reopened.render(props); await flush(); tree = reopened.render(props);
  assert.match(text(tree), /Earlier confirmation outcome unknown/);
  assert.match(text(tree), /112\.00/);
  assert.equal(requests.filter(request => request.action === "pay").length, 1, "opening a review never resumes payment automatically");
  const resume = findAll(tree, node => node.type === "button" && text(node) === "Resume 1 reviewed payment")[0];
  assert.ok(resume);
  assert.equal(findAll(tree, node => node.type === "button" && text(node).startsWith("Confirm pay")).length, 0);
  resume.props.onClick(); await flush(); tree = reopened.render(props);
  assert.deepEqual(requests.filter(request => request.action === "pay"), [{ action: "pay", intentId: "pay-one" }, { action: "pay", intentId: "pay-one" }]);
  assert.match(text(tree), /1 of 1 processed · 1 paid/); reopened.cleanup();
});

test("a mixed review labels new confirmations and recovered requests separately without automatic payment", async t => {
  const requests = [];
  const f = fixture("components/admin/PrintinePaymentDialog.tsx", async (_path, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    return { items: [{ ...reviews[0], resume: true }, reviews[1]] };
  }); t.after(f.cleanup);
  const props = { orderIds: ["one", "two"], onClose() {} };
  f.render(props); await flush(); const tree = f.render(props);
  assert.equal(findAll(tree, node => node.type === "button" && text(node) === "Confirm / reconcile payments").length, 1);
  assert.match(text(tree), /112\.00/); assert.match(text(tree), /25\.00/);
  assert.deepEqual(requests.map(request => request.action), ["review"]);
});

const manualFunding = { simulation: true, mode: "manual", status: "awaiting_payment", review_required: false, currency: "CNY", required_minor: 100,
  reserved_minor: 0, captured_minor: 0, refunded_minor: 0, version: 1 };
const order = id => ({ id, orderNo: id, createdAt: 1, address: { firstName: "Test", lastName: "Customer" }, email: "test@example.test", items: [{ title: "Item", quantity: 1, unitPrice: 1 }],
  total: 1, subtotal: 1, shipping: 0, tags: [], fulfillmentStatus: "unfulfilled", paymentStatus: "not_required", printineFunding: [{ fulfillmentOrderId: "fo-" + id, funding: manualFunding, submitted: true }] });

test("staff sees payment status without actions; owners can review a single or selected fulfillment", t => {
  const props = { orders: [order("ONE")], now: 1 };
  const staff = fixture("app/(admin)/admin/(protected)/orders/OrdersClient.tsx", () => { throw Error("Unexpected request"); }); t.after(staff.cleanup);
  let tree = staff.render({ ...props, canPay: false });
  assert.match(text(tree), /Customer payment/); assert.match(text(tree), /Not charged/); assert.match(text(tree), /Awaiting Printine payment/);
  assert.equal(findAll(tree, node => node.type === "button" && /Review (quote|Printine payments)/.test(text(node))).length, 0);
  findAll(tree, node => node.type === "input" && node.props["aria-label"] === "Select order ONE")[0].props.onChange({ target: { checked: true } });
  tree = staff.render({ ...props, canPay: false }); assert.equal(findAll(tree, node => node.type === "button" && text(node) === "Review Printine payments").length, 0);
  const owner = fixture("app/(admin)/admin/(protected)/orders/OrdersClient.tsx", () => {}); t.after(owner.cleanup);
  tree = owner.render({ ...props, canPay: true });
  findAll(tree, node => node.type === "button" && text(node) === "Review quote")[0].props.onClick();
  tree = owner.render({ ...props, canPay: true });
  let dialog = findAll(tree, node => node.type === "PaymentDialog")[0];
  assert.deepEqual(dialog.props.orderIds, ["ONE"]); assert.equal(dialog.props.fulfillmentOrderId, "fo-ONE"); dialog.props.onClose();
  tree = owner.render({ ...props, canPay: true });
  findAll(tree, node => node.type === "input" && node.props["aria-label"] === "Select order ONE")[0].props.onChange({ target: { checked: true } });
  tree = owner.render({ ...props, canPay: true });
  findAll(tree, node => node.type === "button" && text(node) === "Review Printine payments")[0].props.onClick();
  tree = owner.render({ ...props, canPay: true }); dialog = findAll(tree, node => node.type === "PaymentDialog")[0];
  assert.deepEqual(dialog.props.orderIds, ["ONE"]); assert.equal(dialog.props.fulfillmentOrderId, undefined);
});

test("CSV still exports all matching pages with independent customer and Printine payment columns", async t => {
  const previous = { window: globalThis.window, document: globalThis.document, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  t.after(() => { globalThis.window = previous.window; globalThis.document = previous.document; URL.createObjectURL = previous.create; URL.revokeObjectURL = previous.revoke; });
  let blob;
  URL.createObjectURL = value => { blob = value; return "blob:export"; }; URL.revokeObjectURL = () => {};
  globalThis.document = { createElement: () => ({ click() {} }) }; globalThis.window = { setTimeout: callback => callback() };
  const f = fixture("app/(admin)/admin/(protected)/orders/OrdersClient.tsx", () => {}); t.after(f.cleanup);
  const tree = f.render({ orders: Array.from({ length: 25 }, (_, index) => order("ORDER" + index)), now: 1, canPay: false });
  findAll(tree, node => node.type === "button" && text(node).trim() === "Export CSV")[0].props.onClick();
  const csv = await blob.text();
  assert.equal(csv.trim().split("\n").length, 26);
  assert.match(csv, /"Customer payment","Printine payment"/);
  assert.match(csv, /ORDER24/);
});

test("demo order browsing keeps filters available and disables exports and bulk selection", t => {
  const f = fixture("app/(admin)/admin/(protected)/orders/OrdersClient.tsx", () => {}, { readOnly: true }); t.after(f.cleanup);
  const tree = f.render({ orders: [order("DEMO-ORDER")], now: 1, canPay: false });
  const buttons = findAll(tree, node => node.type === "button");
  assert.equal(buttons.find(node => text(node).trim() === "Export CSV").props.disabled, true);
  assert.ok(findAll(tree, node => node.type === "input" && node.props.type === "checkbox").every(node => node.props.disabled === true));
  assert.ok(buttons.some(node => !node.props.disabled && /All orders/.test(text(node))));
});

test("100 selected orders can open a review while 101 are blocked with the batch limit", t => {
  const props = { orders: Array.from({ length: 101 }, (_, index) => order("ORDER" + index)), now: 1, canPay: true };
  const f = fixture("app/(admin)/admin/(protected)/orders/OrdersClient.tsx", () => {}); t.after(f.cleanup);
  let tree;
  for (let page = 0; page < 5; page++) {
    tree = f.render(props);
    findAll(tree, node => node.type === "input" && node.props["aria-label"] === "Select all orders on this page")[0].props.onChange({ target: { checked: true } });
    tree = f.render(props);
    if (page < 4) findAll(tree, node => node.type === "button" && text(node) === "Next")[0].props.onClick();
  }
  let review = findAll(tree, node => node.type === "button" && text(node) === "Review Printine payments")[0];
  assert.equal(review.props.disabled, false); review.props.onClick(); tree = f.render(props);
  const dialog = findAll(tree, node => node.type === "PaymentDialog")[0];
  assert.equal(dialog.props.orderIds.length, 100); dialog.props.onClose();
  tree = f.render(props); findAll(tree, node => node.type === "button" && text(node) === "Next")[0].props.onClick();
  tree = f.render(props); findAll(tree, node => node.type === "input" && node.props["aria-label"] === "Select all orders on this page")[0].props.onChange({ target: { checked: true } });
  tree = f.render(props); review = findAll(tree, node => node.type === "button" && text(node) === "Review Printine payments")[0];
  assert.equal(review.props.disabled, true); assert.equal(review.props.title, "Select up to 100 orders");
});

test("detail payment actions require owner/admin and the original connected App, while automatic funding remains read only", async t => {
  const previous = globalThis.window;
  const mounted = [];
  globalThis.window = { setInterval: () => 1, clearInterval() {} }; t.after(() => { mounted.forEach(item => item.cleanup()); globalThis.window = previous; });
  const props = { orderId: "order", fulfillmentOrderId: "fo", externalOrderId: "ORDER-P1", requiredAppId: "app", requiredEnvironment: "development",
    connectedAppId: "app", connectedEnvironment: "development", items: [{ title: "Shoes", quantity: 1, index: 0 }] };
  const response = { fulfillment: { state: "accepted", environment: "development", printineOrderId: "remote", status: "created", version: 1, receipt: { funding: manualFunding } } };
  for (const [canPay, connectedAppId, expected] of [[false, "app", false], [true, "other", false], [true, "app", true]]) {
    const f = fixture("app/(admin)/admin/(protected)/orders/[id]/PrintineFulfillment.tsx", async () => response); mounted.push(f);
    const input = { ...props, canPay, connectedAppId };
    f.render(input); await flush(); let tree = f.render(input);
    const buttons = findAll(tree, node => node.type === "button" && text(node) === "Review Printine payment");
    assert.equal(buttons.length, expected ? 1 : 0);
    if (expected) {
      buttons[0].props.onClick(); tree = f.render(input);
      const dialog = findAll(tree, node => node.type === "PaymentDialog")[0];
      assert.deepEqual(dialog.props.orderIds, ["order"]); assert.equal(dialog.props.fulfillmentOrderId, "fo");
    }
  }
  const auto = fixture("app/(admin)/admin/(protected)/orders/[id]/PrintineFulfillment.tsx", async () => ({ fulfillment: { ...response.fulfillment, receipt: { funding: { ...manualFunding, mode: "automatic", status: "reserved" } } } })); mounted.push(auto);
  auto.render({ ...props, canPay: true }); await flush(); const tree = auto.render({ ...props, canPay: true });
  assert.equal(findAll(tree, node => node.type === "button" && text(node) === "Review Printine payment").length, 0);
  assert.match(text(tree), /another manual payment is unavailable/);
});

test("protected payments require six digits, authorize the exact selection before paying, and require fresh proof for retries", async t => {
  const requests = [], authorization = deferred(); let grants = 0, secondPayments = 0;
  const firstToken = "A".repeat(43), secondToken = "B".repeat(43), retryToken = "C".repeat(43);
  const f = fixture("components/admin/PrintinePaymentDialog.tsx", async (_path, options) => {
    const body = JSON.parse(options.body); requests.push(body);
    if (body.action === "review") return { items: reviews.slice(0, 2), protection: { required: true, enrolled: true } };
    if (body.action === "authorize") {
      grants++;
      return grants === 1 ? authorization.promise : { authorizations: [{ intentId: "pay-two", token: retryToken }] };
    }
    if (body.intentId === "pay-one") return { intentId: "pay-one", state: "succeeded" };
    secondPayments++;
    return { intentId: "pay-two", state: secondPayments === 1 ? "unknown" : "succeeded", ...(secondPayments === 1 ? { error: "Connection interrupted" } : {}) };
  }); t.after(f.cleanup);
  const props = { orderIds: ["one", "two"], onClose() {} };
  const codeInput = tree => findAll(tree, node => node.type === "input" && node.props.id === "payment-verification-code")[0];
  const confirmation = tree => findAll(tree, node => node.type === "button" && text(node).startsWith("Confirm pay"))[0];
  f.render(props); await flush(); let tree = f.render(props);
  assert.match(text(tree), /Authenticator verification required/); assert.equal(confirmation(tree).props.disabled, true);
  codeInput(tree).props.onChange({ target: { value: "12345" } }); tree = f.render(props);
  assert.equal(confirmation(tree).props.disabled, true); confirmation(tree).props.onClick();
  assert.deepEqual(requests.map(request => request.action), ["review"]);
  codeInput(tree).props.onChange({ target: { value: "123456" } }); tree = f.render(props);
  assert.equal(confirmation(tree).props.disabled, false); confirmation(tree).props.onClick(); confirmation(tree).props.onClick();
  assert.deepEqual(requests.at(-1), { action: "authorize", intentIds: ["pay-one", "pay-two"], code: "123456" });
  assert.equal(requests.filter(request => request.action === "authorize").length, 1);
  assert.equal(requests.filter(request => request.action === "pay").length, 0, "no payment is sent while authorization is pending");
  tree = f.render(props); assert.match(text(tree), /Verifying the selected payments/); assert.equal(codeInput(tree).props.disabled, true);
  authorization.resolve({ authorizations: [{ intentId: "pay-one", token: firstToken }, { intentId: "pay-two", token: secondToken }] });
  await flush(); tree = f.render(props);
  assert.deepEqual(requests.filter(request => request.action === "pay"), [{ action: "pay", intentId: "pay-one", authorizationToken: firstToken }, { action: "pay", intentId: "pay-two", authorizationToken: secondToken }]);
  assert.equal(codeInput(tree).props.value, "", "the consumed authenticator code is cleared");
  const retry = findAll(tree, node => node.type === "button" && text(node) === "Retry same payment to reconcile")[0];
  assert.equal(retry.props.disabled, true); retry.props.onClick();
  assert.equal(requests.filter(request => request.action === "pay").length, 2, "retry cannot reuse an old authorization or empty code");
  codeInput(tree).props.onChange({ target: { value: "654321" } }); tree = f.render(props);
  findAll(tree, node => node.type === "button" && text(node) === "Retry same payment to reconcile")[0].props.onClick();
  await flush(); tree = f.render(props);
  assert.deepEqual(requests.filter(request => request.action === "authorize"), [{ action: "authorize", intentIds: ["pay-one", "pay-two"], code: "123456" }, { action: "authorize", intentIds: ["pay-two"], code: "654321" }]);
  assert.deepEqual(requests.at(-1), { action: "pay", intentId: "pay-two", authorizationToken: retryToken });
  assert.equal(codeInput(tree).props.value, ""); assert.match(text(tree), /2 of 2 processed · 2 paid/);
  assert.equal(requests.filter(request => request.action === "review").length, 1, "retry retains the original reviewed intent");
});

test("protected payments link missing enrollment to Security and never pay after authorization failure", async t => {
  for (const enrolled of [false, true]) await t.test(enrolled ? "authorization failure clears the code without sending payment" : "missing enrollment disables confirmation and links Security", async t => {
    const requests = [];
    const f = fixture("components/admin/PrintinePaymentDialog.tsx", async (_path, options) => {
      const body = JSON.parse(options.body); requests.push(body);
      if (body.action === "review") return { items: [reviews[0]], protection: { required: true, enrolled } };
      if (body.action === "authorize") throw Error("Authenticator verification failed");
      throw Error("A protected payment must not be sent");
    }); t.after(f.cleanup);
    const props = { orderIds: ["one"], onClose() {} };
    f.render(props); await flush(); let tree = f.render(props);
    const confirm = () => findAll(tree, node => node.type === "button" && text(node).startsWith("Confirm pay"))[0];
    if (!enrolled) {
      assert.equal(findAll(tree, node => node.props?.href === "/admin/settings/payment-2fa").length, 1);
      assert.equal(findAll(tree, node => node.type === "input" && node.props.id === "payment-verification-code").length, 0);
      assert.equal(confirm().props.disabled, true); confirm().props.onClick(); await flush();
      assert.deepEqual(requests.map(request => request.action), ["review"]);
    } else {
      findAll(tree, node => node.type === "input" && node.props.id === "payment-verification-code")[0].props.onChange({ target: { value: "123456" } });
      tree = f.render(props); confirm().props.onClick(); await flush(); tree = f.render(props);
      assert.match(text(tree), /Authenticator verification failed/);
      assert.equal(findAll(tree, node => node.type === "input" && node.props.id === "payment-verification-code")[0].props.value, "");
      assert.equal(confirm().props.disabled, true);
      assert.deepEqual(requests.map(request => request.action), ["review", "authorize"]);
    }
    assert.equal(requests.filter(request => request.action === "pay").length, 0);
  });
});
