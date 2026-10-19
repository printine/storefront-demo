import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

function fixture(onCommit = async () => {}) {
  const cells = []; let cursor = 0;
  const hooks = {
    ...React,
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = typeof initial === "function" ? initial() : initial;
      return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; return cells[index] ??= { current: initial }; },
  };
  const file = resolve("components/EasyTextInput.tsx"), mod = new Module(file), require = createRequire(file);
  mod.require = id => id === "react" ? hooks : require(id);
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, file);
  const props = { id: "text", label: "Your text", value: "Hello", maxLength: 40, placeholder: "Enter text", onCommit };
  const find = (node, type) => {
    if (!node || typeof node !== "object") return;
    if (node.type === type) return node.props;
    for (const child of React.Children.toArray(node.props?.children)) { const result = find(child, type); if (result) return result; }
  };
  return { props, render: () => {
    cursor = 0;
    const tree = mod.exports.EasyTextInput(props);
    return { input: find(tree, "textarea"), error: find(tree, "p"), retry: find(tree, "button") };
  } };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test("continuous typing stays synchronous while fitting is delayed, including out-of-order completions", async () => {
  const calls = []; let latest = 0;
  const f = fixture(async text => {
    const token = ++latest, wait = deferred(); calls.push({ text, ...wait });
    await wait.promise;
    // The existing product provider commits only the latest text-fitting token.
    if (token === latest) f.props.value = text;
  });
  for (const character of " ABC") {
    const { input } = f.render();
    input.onChange({ target: { value: input.value + character } });
  }
  assert.equal(f.render().input.value, "Hello ABC", "all characters remain visible before any renderer request completes");
  assert.deepEqual(calls.map(call => call.text), ["Hello ", "Hello A", "Hello AB", "Hello ABC"]);
  calls[3].resolve(); await flush();
  assert.equal(f.render().input.value, "Hello ABC");
  calls[0].reject(new Error("Old fitting failed")); calls[1].resolve(); calls[2].resolve(); await flush();
  assert.equal(f.render().input.value, "Hello ABC");
  assert.equal(f.render().error, undefined, "an old failure must not replace the latest successful edit");
});

test("externally synchronized values follow immediately, including while an older local edit is pending", async () => {
  const wait = deferred(), f = fixture(() => wait.promise);
  f.render().input.onChange({ target: { value: "Local draft" } });
  assert.equal(f.render().input.value, "Local draft");
  f.props.value = "Synchronized text";
  assert.equal(f.render().input.value, "Synchronized text");
  wait.reject(new Error("Old local edit failed")); await flush();
  assert.equal(f.render().error, undefined);
  f.props.value = "Another update";
  assert.equal(f.render().input.value, "Another update");
});

test("failed text keeps the user's draft and retries the same text without another keystroke", async () => {
  const calls = [], waits = [deferred(), deferred()];
  const f = fixture(text => { calls.push(text); return waits[calls.length - 1].promise; });
  f.render().input.onChange({ target: { value: "Keep this text" } });
  waits[0].reject(new Error("Font unavailable")); await flush();
  let output = f.render();
  assert.equal(output.input.value, "Keep this text");
  assert.equal(output.input["aria-invalid"], true);
  assert.ok(output.error); assert.ok(output.retry);
  output.retry.onClick();
  assert.deepEqual(calls, ["Keep this text", "Keep this text"]);
  assert.equal(f.render().error, undefined);
  f.props.value = "Keep this text"; waits[1].resolve(); await flush();
  output = f.render();
  assert.equal(output.input.value, "Keep this text");
  assert.equal(output.error, undefined);
  assert.equal(output.input.maxLength, 40);
  assert.equal(output.input["aria-label"], "Your text");
});

test("each mounted variant or field starts from its own committed text", () => {
  const first = fixture(); first.render().input.onChange({ target: { value: "Variant A draft" } });
  const next = fixture(); next.props.value = "Variant B";
  assert.equal(next.render().input.value, "Variant B");
  assert.equal(first.render().input.value, "Variant A draft");
});
