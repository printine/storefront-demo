import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

test("sidebar count survives navigation and refreshes on order changes and visible focus", async t => {
  const previous = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage };
  t.after(() => Object.assign(globalThis, previous));
  const events = new Map(), timers = new Set();
  const surface = { addEventListener(name, callback) { events.set(name, callback); }, removeEventListener(name) { events.delete(name); } };
  globalThis.window = { ...surface, setInterval(callback) { timers.add(callback); return callback; }, clearInterval(callback) { timers.delete(callback); } };
  globalThis.document = { ...surface, visibilityState: "visible" };
  globalThis.localStorage = { getItem: () => null };
  const cells = [], effects = []; let cursor = 0, pathname = "/admin/products", calls = 0;
  const router = { replace() { throw Error("Unexpected redirect"); } };
  const hooks = { ...React,
    useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = initial; return [cells[i], value => { cells[i] = typeof value === "function" ? value(cells[i]) : value; }]; },
    useMemo(callback) { cursor++; return callback(); },
    useEffect(callback, deps) { const i = cursor++, previous = cells[i]; if (!previous || deps.some((value, index) => value !== previous.deps[index])) { effects.push(() => { previous?.cleanup?.(); cells[i] = { deps, cleanup: callback() }; }); } },
  };
  const file = resolve("components/admin/AdminShell.tsx"), mod = new Module(file), require = createRequire(file);
  mod.require = id => id === "react" ? hooks : id === "next/navigation" ? { useRouter: () => router, usePathname: () => pathname }
    : id === "next/link" ? { __esModule: true, default: "a" } : id.endsWith("auth-client") ? { getSession: async () => ({ name: "Admin", role: "owner" }), adminRequest: async () => { calls++; return { unfulfilled: 2 }; } }
      : id.endsWith("order-counts") ? { ORDER_COUNTS_UPDATED: "order-updated" }
        : id === "./SidebarWalletBalance" ? { SidebarWalletBalance: () => null } : id === "./AdminAccess" ? { AdminOwnerContext: { Provider: "owner-provider" }, AdminReadOnlyContext: { Provider: "provider" }, AdminWriteContext: { Provider: "provider" }, DemoPrivateNotice: "div" } : require(id);
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, file);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  function render() { cursor = 0; mod.exports.AdminShell({ children: "page" }); effects.splice(0).forEach(effect => effect()); }
  render(); await flush(); render(); await flush();
  assert.equal(calls, 1);
  pathname = "/admin/orders"; render(); await flush();
  pathname = "/admin/products"; render(); await flush();
  assert.equal(calls, 1, "navigation must not trigger another full count query");
  events.get("order-updated")(); await flush(); assert.equal(calls, 2);
  events.get("focus")(); await flush(); assert.equal(calls, 3);
  globalThis.document.visibilityState = "hidden";
  [...timers][0](); await flush(); assert.equal(calls, 3);
  for (const cell of cells) cell?.cleanup?.();
  assert.equal(timers.size, 0);
});
