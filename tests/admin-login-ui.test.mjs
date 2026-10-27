import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";
const flush = () => new Promise(done => setImmediate(done));
function all(node, predicate) { if (!node || typeof node !== "object") return []; return [...(predicate(node) ? [node] : []), ...React.Children.toArray(node.props?.children).flatMap(child => all(child, predicate))]; }
function text(node) { if (node == null || typeof node === "boolean") return ""; if (typeof node !== "object") return String(node); return React.Children.toArray(node.props?.children).map(text).join(""); }
function fixture(t, { signIn = async () => {}, demoEnabled = false } = {}) {
  const previousWindow = globalThis.window, redirects = [], requests = [], logins = [], demoFlags = [];
  globalThis.window = { location: { assign: path => redirects.push(path) } };
  const cells = [], effects = []; let cursor = 0;
  const hooks = { ...React,
    useState(initial) { const index = cursor++; if (!(index in cells)) cells[index] = initial; return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }]; },
    useRef(initial) { const index=cursor++; if(!(index in cells))cells[index]={current:initial??{getToken:async()=>undefined,reset(){}}};return cells[index]; },
    useEffect(callback, deps) { const index = cursor++, previous = cells[index]; if (!previous || deps.some((value, index) => value !== previous.deps[index])) effects.push(() => { previous?.cleanup?.(); cells[index] = { deps, cleanup: callback() }; }); },
  };
  const file = resolve("app/(admin)/admin/login/page.tsx"), mod = new Module(file), require = createRequire(file);
  mod.require = id => id === "react" ? hooks : id === "next/link" ? { __esModule: true, default: "a" }
    : id.endsWith(".module.css") ? { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) }
      : id === "@/components/TurnstileChallenge" ? {TurnstileChallenge:"turnstile-challenge"}
      : id === "@/components/admin/AuthBrand" ? { AuthBrand: "auth-brand" }
        : id === "@/lib/admin/auth-client" ? {
          login: async (...args) => { logins.push(args); return signIn(...args); },
          adminRequest: async (path, options) => { requests.push({ path, options }); return { enabled: demoEnabled }; },
          setAdminReadOnlySession: value => demoFlags.push(value),
        } : require(id);
  mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
  t.after(() => { cells.forEach(cell => cell?.cleanup?.()); globalThis.window = previousWindow; });
  return { redirects, requests, logins, demoFlags, render() { cursor = 0; const tree = mod.exports.default(); effects.splice(0).forEach(effect => effect()); return tree; } };
}
const field = (tree,id) => all(tree,node => node.type === "input" && node.props.id === id)[0];
const change = (input,value) => input.props.onChange({target:{value}});

test("password visibility is local only and preserves browser credential autofill semantics",async t=>{
  const f=fixture(t);let tree=f.render();await flush();tree=f.render();
  assert.equal(field(tree,"admin-login-email").props.autoComplete,"username");
  assert.equal(field(tree,"admin-login-password").props.autoComplete,"current-password");
  change(field(tree,"admin-login-password"),"public-fixture-password");tree=f.render();
  all(tree,node=>node.props["aria-label"]==="Show password")[0].props.onClick();tree=f.render();
  assert.equal(field(tree,"admin-login-password").props.type,"text");assert.equal(field(tree,"admin-login-password").props.value,"public-fixture-password");
  all(tree,node=>node.props["aria-label"]==="Hide password")[0].props.onClick();tree=f.render();
  assert.equal(field(tree,"admin-login-password").props.type,"password");assert.deepEqual(f.logins,[]);
});

test("sign-in keeps remember choice, disables submissions in flight and displays accessible failures",async t=>{
  let reject;
  const f=fixture(t,{signIn:()=>new Promise((_resolve,fail)=>{reject=fail;})});let tree=f.render();await flush();tree=f.render();
  change(field(tree,"admin-login-email"),"fixture@example.test");change(field(tree,"admin-login-password"),"public-fixture-password");
  all(tree,node=>node.type==="input"&&node.props.type==="checkbox")[0].props.onChange({target:{checked:false}});tree=f.render();
  const pending=all(tree,node=>node.type==="form")[0].props.onSubmit({preventDefault(){}});await flush();tree=f.render();
  assert.deepEqual(f.logins,[["fixture@example.test","public-fixture-password",false]]);
  assert.equal(all(tree,node=>node.type==="button"&&node.props.type==="submit")[0].props.disabled,true);
  reject(Error("The email or password is incorrect."));await pending;tree=f.render();
  assert.equal(text(all(tree,node=>node.props.role==="alert")[0]),"The email or password is incorrect.");
  assert.equal(all(tree,node=>node.type==="button"&&node.props.type==="submit")[0].props.disabled,false);assert.deepEqual(f.redirects,[]);
});

test("successful merchant sign-in and read-only demo entry keep the existing cache-dropping navigation",async t=>{
  const f=fixture(t);f.render();await flush();let tree=f.render();
  change(field(tree,"admin-login-email"),"fixture@example.test");change(field(tree,"admin-login-password"),"public-fixture-password");tree=f.render();
  await all(tree,node=>node.type==="form")[0].props.onSubmit({preventDefault(){}});assert.deepEqual(f.redirects,["/admin/dashboard"]);
  const demo=fixture(t,{demoEnabled:true});demo.render();await flush();tree=demo.render();
  const demoButton=all(tree,node=>node.type==="button"&&text(node).includes("Explore the read-only demo"))[0];
  await demoButton.props.onClick();await flush();assert.deepEqual(demo.demoFlags,[true]);assert.deepEqual(demo.redirects,["/admin/dashboard"]);
  assert.equal(demo.requests.at(-1).path,"/auth/demo");assert.equal(demo.requests.at(-1).options.method,"POST");
});
