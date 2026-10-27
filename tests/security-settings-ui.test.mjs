import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

const flush = () => new Promise(done => setImmediate(done));
const status = (extra = {}) => ({ protectionRequired: false, policyVersion: 0, authenticatorEnabled: false, recoveryCodesRemaining: 0, pendingSetup: false, updatedAt: null, ...extra });
const publicSetupKey = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const publicSetupUri = `otpauth://totp/Printine%20Demo%20Store%3Afixture%40example.test?secret=${publicSetupKey}&issuer=Printine%20Demo%20Store&algorithm=SHA1&digits=6&period=30`;
function preview(name, tree) {
  const directory = process.env.PRINTINE_UI_PREVIEW_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  const css = readFileSync("app/admin-globals.css", "utf8") + readFileSync("components/admin/SecuritySettings.module.css", "utf8").replace(/:global\(([^)]+)\)/g, "$1");
  const markup = renderToStaticMarkup(tree).replace("<dialog ", `<dialog ${name === "error" ? "open " : ""}`);
  writeFileSync(resolve(directory, name + ".html"), `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}.preview-note{padding:10px 24px;background:#fff6d9;color:#6b5014;font:12px/1.5 sans-serif}.preview-content{max-width:1100px;margin:0 auto;padding:28px 24px}.preview-backdrop{position:fixed;inset:0;background:#15203366;z-index:1}.dialog{z-index:2;background:#fff}</style></head><body><div class="preview-note">Local UI test · Synthetic setup key · No real account or security settings changed</div><main class="preview-content">${markup}</main>${name === "error" ? '<div class="preview-backdrop"></div>' : ''}</body></html>`);
}
function all(node, predicate) {
  if (!node || typeof node !== "object") return [];
  return [...(predicate(node) ? [node] : []), ...React.Children.toArray(node.props?.children).flatMap(child => all(child, predicate))];
}
function text(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return React.Children.toArray(node.props?.children).map(text).join("");
}
const button = (tree, label) => all(tree, node => node.type === "button" && text(node).trim() === label)[0];
function input(tree, label) {
  const field = all(tree, node => node.type === "label" && text(node) === label)[0];
  return all(field, node => node.type === "input")[0];
}
function fixture(t, { readOnly = false, canWrite = true, initial = status(), respond = () => { throw Error("Unexpected mutation"); } } = {}) {
  const previousWindow = globalThis.window, timers = new Map(); let timerId = 0;
  globalThis.window = { setTimeout(callback) { timers.set(++timerId, callback); return timerId; }, clearTimeout(id) { timers.delete(id); } };
  const cells = [], effects = [], requests = [], focusedErrors = []; let cursor = 0;
  const hooks = { ...React,
    useState(initialValue) { const index = cursor++; if (!(index in cells)) cells[index] = typeof initialValue === "function" ? initialValue() : initialValue;
      return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }]; },
    useRef(initialValue) { const index = cursor++; if (!(index in cells)) cells[index] = { current: initialValue }; return cells[index]; },
    useEffect(callback, deps) { const index = cursor++, previous = cells[index]; if (!previous || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => {
      previous?.cleanup?.(); cells[index] = { deps, cleanup: callback() };
    }); },
  };
  const path = resolve("components/admin/SecuritySettings.tsx"), mod = new Module(path), require = createRequire(path);
  mod.require = id => id === "react" ? hooks : id === "next/link" ? { __esModule: true, default: "a" }
    : id === "./SecuritySettings.module.css" ? { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
      : id === "./AdminAccess" ? { useAdminReadOnly: () => readOnly, useAdminCanWrite: () => canWrite, DemoPrivateNotice: "private-notice" }
        : id === "@/lib/admin/auth-client" ? { adminRequest: async (route, options) => {
          const body = options?.body ? JSON.parse(options.body) : undefined; requests.push({ route, method: options?.method ?? "GET", body });
          return body ? respond(body) : initial;
        } } : require(id);
  mod._compile(ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, path);
  t.after(() => { for (const cell of cells) cell?.cleanup?.(); globalThis.window = previousWindow; });
  return { requests, timers, focusedErrors,
    render() { cursor = 0; const outer = mod.exports.SecuritySettings(); const tree = typeof outer.type === "function" ? outer.type(outer.props) : outer; all(tree, node => node.props?.id === "security-verification-error").forEach(node => { node.props.ref.current = { focus() { focusedErrors.push(node.props.id); } }; }); effects.splice(0).forEach(effect => effect()); return tree; },
  };
}
const submit = async form => { await form.props.onSubmit({ preventDefault() {} }); await flush(); };
const actionForm = tree => all(all(tree, node => node.type === "dialog")[0], node => node.type === "form")[0];
const change = (element, value) => element.props.onChange({ target: { value } });

test("public demo and staff never mount private security UI or request its API", async t => {
  for (const options of [{ readOnly: true }, { canWrite: false }, { readOnly: true, canWrite: false }]) {
    const f = fixture(t, options), tree = f.render(); await flush();
    assert.equal(all(tree, node => node.type === "private-notice").length, 1);
    assert.equal(all(tree, node => node.type === "form").length, 0);
    assert.deepEqual(f.requests, []);
  }
});

test("enrollment displays a one-time setup key, confirms server-side, then clears it and lets recovery codes be dismissed", async t => {
  const codes = ["RECOVERY-ONE", "RECOVERY-TWO"];
  const f = fixture(t, { respond: body => body.action === "start_enrollment"
    ? { secret: publicSetupKey, otpAuthUri: publicSetupUri, expiresAt: Math.floor(Date.now() / 1000) + 600 }
    : body.action === "confirm_enrollment" ? { status: status({ authenticatorEnabled: true, recoveryCodesRemaining: 2 }), recoveryCodes: codes } : assert.fail("Unexpected mutation") });
  f.render(); await flush(); let tree = f.render();
  assert.equal(button(tree, "Save protection").props.disabled, true);
  button(tree, "Set up authenticator").props.onClick(); tree = f.render();
  assert.equal(input(tree, "Authenticator code"), undefined, "first enrollment uses the account password");
  change(input(tree, "Account password"), "fixture-password"); tree = f.render(); await submit(actionForm(tree)); tree = f.render();
  assert.match(text(tree), new RegExp(publicSetupKey));
  const qr = all(tree, node => node.props?.["aria-label"] === "Authenticator setup QR code")[0];
  assert.equal(qr.props.value, publicSetupUri, "encode the exact URI supplied by the authenticated server");
  const svg = renderToStaticMarkup(qr);
  assert.match(svg, /^<svg /); assert.doesNotMatch(svg, /<image|<script|<foreignObject|otpauth:|GEZDGNBV/);
  preview("qr", tree);
  assert.equal(all(tree, node => typeof node.props?.href === "string" && node.props.href.startsWith("otpauth:")).length, 0, "do not send secret-bearing URI to a browser handler");
  assert.equal(all(tree, node => node.type === "input" && node.props.value === "fixture-password").length, 0);
  const setupInput = all(tree, node => node.props?.["aria-label"] === "Setup authenticator code")[0];
  change(setupInput, "123456"); tree = f.render();
  const setupForm = all(tree, node => node.type === "form")[0]; await submit(setupForm); tree = f.render();
  assert.doesNotMatch(text(tree), new RegExp(publicSetupKey));
  assert.equal(all(tree, node => node.props?.["aria-label"] === "Authenticator setup QR code").length, 0, "remove the encoded credential on confirmation");
  assert.deepEqual(f.requests.filter(row => row.method === "POST").map(row => row.body.action), ["start_enrollment", "confirm_enrollment"]);
  assert.deepEqual(f.requests.at(-1).body, { action: "confirm_enrollment", code: "123456" });
  assert.match(text(tree), /RECOVERY-ONE/); assert.match(text(tree), /Wait for a fresh authenticator code/);
  assert.equal(f.timers.size, 0, "secret expiry timer is cleared after confirmation");
  button(tree, "I’ve saved these codes").props.onClick(); tree = f.render();
  assert.doesNotMatch(text(tree), /RECOVERY-ONE|RECOVERY-TWO/);
});

test("changing store protection submits only after password and fresh authenticator step-up and carries the policy version", async t => {
  const initial = status({ authenticatorEnabled: true, recoveryCodesRemaining: 10, policyVersion: 7 });
  const f = fixture(t, { initial, respond: body => {
    assert.deepEqual(body, { action: "set_protection", password: "fixture-password", code: "654321", enabled: true, version: 7 });
    return { status: { ...initial, protectionRequired: true, policyVersion: 8 } };
  } });
  f.render(); await flush(); let tree = f.render();
  all(tree, node => node.type === "input" && node.props.type === "checkbox")[0].props.onChange({ target: { checked: true } }); tree = f.render();
  button(tree, "Save protection").props.onClick(); tree = f.render();
  assert.equal(f.requests.length, 1, "a draft or opening verification must not change payment policy");
  assert.match(text(actionForm(tree)), /enable mandatory payment verification/);
  await submit(actionForm(tree)); tree = f.render();
  assert.equal(f.requests.length, 1, "missing proof must not send a request");
  change(input(tree, "Account password"), "fixture-password"); change(input(tree, "Authenticator code"), "654321"); tree = f.render();
  await submit(actionForm(tree)); tree = f.render();
  assert.equal(f.requests.length, 2); assert.equal(button(tree, "Save protection").props.disabled, true);
  assert.equal(button(tree, "Remove authenticator").props.disabled, true);
  assert.equal(actionForm(tree), undefined, "step-up closes and credentials leave the rendered form after success");
});

test("recovery consumes a code only to start replacement while mandatory protection remains active", async t => {
  const initial = status({ authenticatorEnabled: true, protectionRequired: true, recoveryCodesRemaining: 2 });
  const f = fixture(t, { initial, respond: body => {
    assert.deepEqual(body, { action: "start_recovery", password: "fixture-password", recoveryCode: "RECOVERY-ONE" });
    return { secret: publicSetupKey, otpAuthUri: publicSetupUri, expiresAt: Math.floor(Date.now() / 1000) + 600 };
  } });
  f.render(); await flush(); let tree = f.render();
  button(tree, "Use a recovery code").props.onClick(); tree = f.render();
  change(input(tree, "Account password"), "fixture-password"); change(input(tree, "Recovery code"), "RECOVERY-ONE"); tree = f.render();
  await submit(actionForm(tree)); tree = f.render();
  assert.equal(all(tree, node => node.type === "input" && node.props.type === "checkbox")[0].props.checked, true);
  assert.equal(button(tree, "Remove authenticator").props.disabled, true);
  assert.match(text(tree), /Existing payment protection stays in effect/);
  assert.doesNotMatch(text(tree), /RECOVERY-ONE/);
  assert.equal(f.requests.filter(row => row.method === "POST").length, 1);
  [...f.timers.values()][0](); tree = f.render();
  assert.doesNotMatch(text(tree), new RegExp(publicSetupKey));
  assert.match(text(tree), /setup key expired/);
  assert.equal(all(tree, node => node.props?.["aria-label"] === "Authenticator setup QR code").length, 0);
});

test("failed step-up clears submitted proof and cancellation never mutates security settings", async t => {
  const f = fixture(t, { initial: status({ authenticatorEnabled: true }), respond: () => { throw Error("Verification failed or this code was already used."); } });
  f.render(); await flush(); let tree = f.render();
  button(tree, "Replace recovery codes").props.onClick(); tree = f.render();
  change(input(tree, "Account password"), "fixture-password"); change(input(tree, "Authenticator code"), "654321"); tree = f.render();
  await submit(actionForm(tree)); tree = f.render();
  assert.match(text(tree), /Verification failed or this code was already used/);
  assert.equal(f.focusedErrors.at(-1), "security-verification-error");
  assert.equal(actionForm(tree).props["aria-describedby"], "security-verification-error");
  preview("error", tree);
  assert.equal(input(tree, "Account password").props.value, ""); assert.equal(input(tree, "Authenticator code").props.value, "");
  button(tree, "Cancel").props.onClick(); tree = f.render();
  assert.equal(actionForm(tree), undefined); assert.equal(f.requests.length, 2);
});


test("first-time setup failures request the password without asking for an authenticator that is not enrolled", async t => {
  const f = fixture(t, { respond: () => { throw Error("Verification failed or this code was already used. Check your password and use a new authenticator code."); } });
  f.render(); await flush(); let tree = f.render();
  button(tree, "Set up authenticator").props.onClick(); tree = f.render();
  change(input(tree, "Account password"), "incorrect-fixture-password"); tree = f.render();
  await submit(actionForm(tree)); tree = f.render();
  const alert = all(tree, node => node.props?.role === "alert")[0];
  assert.match(text(alert), /Verification failed/); assert.match(text(alert), /Check your account password and try again/);
  assert.doesNotMatch(text(alert), /new authenticator code/); assert.equal(input(tree, "Authenticator code"), undefined);
  assert.equal(f.focusedErrors.at(-1), "security-verification-error");
  assert.equal(all(tree, node => node.props?.["aria-label"] === "Authenticator setup QR code").length, 0);
});
