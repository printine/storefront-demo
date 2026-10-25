import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import ts from "typescript";

const filename = resolve("lib/server/totp.ts");
const mod = new Module(filename);
mod.require = createRequire(filename);
mod._compile(ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { generateTotpSecret, totpCode, verifyTotp } = mod.exports;
// Public RFC test material, not a merchant credential.
const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const period = 30_000;

// https://datatracker.ietf.org/doc/html/rfc6238#appendix-B
const vectors = [
  [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
  [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"],
];

test("TOTP matches all RFC 6238 SHA-1 vectors, preserves leading zeroes and supports dates after 2038", () => {
  for (const [seconds, expected] of vectors) {
    assert.equal(totpCode(secret, seconds * 1000, 8), expected);
    assert.equal(totpCode(secret, seconds * 1000), expected.slice(-6));
  }
});

test("the moving factor matches RFC 4226 Appendix D counter vectors", () => {
  const values = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  values.forEach((expected, step) => assert.equal(totpCode(secret, step * period), expected));
});

test("the counter retains its upper 32 bits", () => {
  const timeMs = 4_294_967_296 * period;
  assert.equal(totpCode(secret, timeMs), "999456");
  assert.notEqual(totpCode(secret, timeMs), totpCode(secret, 0));
  assert.equal(verifyTotp(secret, "999456", { nowMs: timeMs }), 4_294_967_296);
});

test("generated secrets contain 160 random bits in authenticator-compatible unpadded Base32", () => {
  const values = Array.from({ length: 32 }, () => generateTotpSecret());
  assert.equal(new Set(values).size, values.length);
  for (const value of values) {
    assert.equal(/^[A-Z2-7]{32}$/.test(value), true);
    assert.equal(verifyTotp(value, totpCode(value, 1_700_000_000_000), { nowMs: 1_700_000_000_000 }), Math.floor(1_700_000_000_000 / period));
  }
  assert.equal(totpCode(secret.toLowerCase(), 59_000), "287082");
});

test("verification permits only the current and one adjacent 30-second step", () => {
  const step = Math.floor(1_700_000_000_000 / period), timeMs = step * period + 12_345;
  for (const offset of [-1, 0, 1]) {
    assert.equal(verifyTotp(secret, totpCode(secret, (step + offset) * period), { nowMs: timeMs }), step + offset);
  }
  for (const offset of [-2, 2]) {
    assert.equal(verifyTotp(secret, totpCode(secret, (step + offset) * period), { nowMs: timeMs }), null);
  }
  const code = totpCode(secret, step * period);
  assert.equal(verifyTotp(secret, code, { nowMs: (step + 1) * period }), step);
  assert.equal(verifyTotp(secret, code, { nowMs: (step + 2) * period }), null);
});

test("accepted timestep state rejects a repeated or older token and accepts the next unused token", () => {
  const step = Math.floor(1_700_000_000_000 / period), timeMs = step * period;
  const code = totpCode(secret, timeMs);
  const accepted = verifyTotp(secret, code, { nowMs: timeMs, lastStep: step - 1 });
  assert.equal(accepted, step);
  assert.equal(verifyTotp(secret, code, { nowMs: timeMs, lastStep: accepted }), null);
  assert.equal(verifyTotp(secret, code, { nowMs: timeMs + period, lastStep: accepted }), null);
  assert.equal(verifyTotp(secret, totpCode(secret, timeMs - period), { nowMs: timeMs, lastStep: accepted }), null);
  assert.equal(verifyTotp(secret, totpCode(secret, timeMs + period), { nowMs: timeMs, lastStep: accepted }), step + 1);
});

test("a real adjacent-step numeric collision cannot replay a consumed token", () => {
  // Fixed collision for the public RFC key; no brute-force search runs in the suite.
  const first = 59_061_240, second = 59_061_241;
  assert.equal(totpCode(secret, first * period), "963181");
  assert.equal(totpCode(secret, second * period), "963181");
  assert.equal(verifyTotp(secret, "963181", { nowMs: second * period, lastStep: first - 1 }), second);
  assert.equal(verifyTotp(secret, "963181", { nowMs: second * period, lastStep: first }), null);
  assert.equal(verifyTotp(secret, "963181", { nowMs: second * period, lastStep: second }), null);
});

test("epoch verification never creates a negative moving factor", () => {
  assert.equal(verifyTotp(secret, "755224", { nowMs: 0 }), 0);
  assert.equal(verifyTotp(secret, "755224", { nowMs: 0, lastStep: 0 }), null);
});

test("six-digit verification rejects coercion, whitespace, Unicode digits and oversized submissions", () => {
  for (const code of [287082, null, undefined, {}, "28708", "94287082", " 287082", "287082 ", "２８７０８２", "2e0000", "1".repeat(100_000)]) {
    assert.equal(verifyTotp(secret, code, { nowMs: 59_000 }), null);
  }
});

test("malformed, non-canonical, undersized and oversized secrets fail closed without echoing values", () => {
  for (const value of ["", "JBSWY3DPEHPK3PXP", "A".repeat(33), "A".repeat(32) + "=", "A".repeat(104), "0".repeat(32), "1".repeat(32), "A".repeat(31) + " ", "A".repeat(102) + "B", null, {}]) {
    assert.equal(verifyTotp(value, "287082", { nowMs: 59_000 }), null);
    assert.throws(() => totpCode(value, 59_000), { message: "Invalid authenticator secret." });
  }
});

test("invalid clocks, replay counters and generation options cannot open the acceptance window", () => {
  for (const timeMs of [-1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 1.5, "59000"]) {
    assert.equal(verifyTotp(secret, "287082", { nowMs: timeMs }), null);
    assert.throws(() => totpCode(secret, timeMs), RangeError);
  }
  for (const lastStep of [-2, NaN, Infinity, 0.5, "0", null]) {
    assert.equal(verifyTotp(secret, "287082", { nowMs: 59_000, lastStep }), null);
  }
  for (const digits of [0, 5, 7, 9, Infinity, "6"]) assert.throws(() => totpCode(secret, 59_000, digits), RangeError);
});
