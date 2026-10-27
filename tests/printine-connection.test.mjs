import test from "node:test";
import {credentialGrantHeaders} from "./helpers/credential-grants.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server.js";
import ts from "typescript";

const originalKey = "pk_sandbox_private_original_credential_1234";
const replacementKey = "pk_sandbox_private_replacement_credential_5678";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("db/schema.sql", "utf8"));
  t.after(() => db.close());
  const previousEncryptionKey = process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY;
  process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY = "f".repeat(64);
  t.after(() => {
    if (previousEncryptionKey === undefined) delete process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY;
    else process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY = previousEncryptionKey;
  });
  for (const role of ["owner", "admin", "staff"]) {
    db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
      .run(role, role, role + "@test.invalid", "unused", role, "active", 1, 1);
    db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)")
      .run(createHash("sha256").update(role).digest("hex"), role, 1, Math.floor(Date.now() / 1000) + 3600);
  }
  const state = { data: { appId: "app_one", workspaceId: "workspace_one", environment: "development", scopes: ["models:read", "assets:read"] }, calls: [], status: 200, message: "", networkError: false };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    state.calls.push({ url, options });
    if (state.networkError) throw Error("Internal transport credential " + replacementKey);
    return Response.json(state.status === 200 ? { data: state.data } : { error: { message: state.message, code: "INVALID_API_KEY" } }, { status: state.status });
  });
  const cache = new Map();
  function load(file) {
    file = resolve(file);
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file), req = createRequire(file);
    cache.set(file, mod);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return req(id);
      const path = id.startsWith("@/") ? resolve(id.slice(2) + ".ts") : resolve(dirname(file), id + ".ts");
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db, databasePath: () => { throw Error("No local credential file may be created in tests"); } };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, file);
    return mod.exports;
  }
  const route = load("app/api/admin/printine/connection/route.ts");
  function request(role = "owner", body, method = body === undefined ? "GET" : "POST", headers = {}) {
    return new NextRequest("https://shop.test/api/admin/printine/connection", {
      method, headers: { ...(method!=="GET"?credentialGrantHeaders(db,role,"printine"):{}),...(role ? { cookie: "printine_admin_session=" + role } : {}), "content-type": "application/json", "x-printine-request": "1", origin: "https://shop.test", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  const connect = (key = originalKey, role = "owner") => route.POST(request(role, { action: "connect", apiKey: key }));
  return { db, state, route, request, connect };
}

test("API connection stores only encrypted credentials and returns a masked status for connect, verify, and read", async t => {
  const f = fixture(t);
  const connected = await f.connect();
  assert.equal(connected.status, 200);
  const status = await connected.json();
  assert.equal(status.keySuffix, "1234");
  assert.equal(status.environment, "development");
  assert.equal(status.appId, "app_one");
  assert.deepEqual(status.scopes, ["models:read", "assets:read"]);
  const row = f.db.prepare("SELECT * FROM printine_connection").get();
  assert.notEqual(row.encrypted_key, originalKey);
  assert.equal(JSON.stringify(row).includes(originalKey), false);
  assert.equal(f.state.calls[0].options.headers.Authorization, "Bearer " + originalKey);
  assert.equal(f.state.calls[0].options.cache, "no-store");
  for (const response of [await f.route.GET(f.request("staff")), await f.route.POST(f.request("admin", { action: "verify" }))]) {
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.equal(text.includes(originalKey), false);
    assert.equal(text.includes("encrypted_key"), false);
  }
});

test("verified replacement updates only the current credential and disconnect clears it", async t => {
  const f = fixture(t);
  assert.equal((await f.connect()).status, 200);
  const before = f.db.prepare("SELECT encrypted_key FROM printine_connection").get().encrypted_key;
  const response = await f.connect(replacementKey, "admin");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).keySuffix, "5678");
  assert.notEqual(f.db.prepare("SELECT encrypted_key FROM printine_connection").get().encrypted_key, before);
  assert.equal((await f.route.DELETE(f.request("owner", undefined, "DELETE"))).status, 200);
  assert.equal((await f.route.GET(f.request("owner")).json()).connected, false);
});

test("untrusted upstream error text and transport errors never reveal the submitted or stored key", async t => {
  const f = fixture(t);
  await f.connect();
  const before = f.db.prepare("SELECT * FROM printine_connection").get();
  f.state.status = 401;
  f.state.message = "Denied secret " + replacementKey;
  const response = await f.connect(replacementKey);
  assert.equal(response.status, 401);
  assert.match(await response.text(), /invalid or has been revoked/);
  assert.deepEqual(f.db.prepare("SELECT * FROM printine_connection").get(), before);
  f.state.message = "Denied stored secret " + originalKey;
  const verified = await f.route.POST(f.request("owner", { action: "verify" }));
  assert.equal(verified.status, 401);
  assert.equal((await verified.text()).includes(originalKey), false);
  f.state.networkError = true;
  const failed = await f.connect(replacementKey);
  assert.equal(failed.status, 502);
  assert.equal((await failed.text()).includes(replacementKey), false);
  assert.deepEqual(f.db.prepare("SELECT * FROM printine_connection").get(), before);
});

test("a malformed key verification payload cannot echo a full credential through status fields", async t => {
  const f = fixture(t);
  f.state.data.appId = originalKey;
  const response = await f.connect();
  assert.equal(response.status, 502);
  assert.equal((await response.text()).includes(originalKey), false);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS total FROM printine_connection").get().total, 0);
});

test("verification rejects a credential echoed through scopes and preserves the previous scope list", async t => {
  const f = fixture(t);
  await f.connect();
  f.state.data.scopes = ["models:read", originalKey];
  const response = await f.route.POST(f.request("owner", { action: "verify" }));
  assert.equal(response.status, 502);
  assert.equal((await response.text()).includes(originalKey), false);
  assert.deepEqual((await f.route.GET(f.request("owner")).json()).scopes, ["models:read", "assets:read"]);
});

test("permissions and same-origin checks reject unauthorized connection mutations before upstream requests", async t => {
  const f = fixture(t);
  assert.equal(f.route.GET(f.request(null)).status, 401);
  for (const role of [null, "staff"]) {
    assert.equal((await f.connect(originalKey, role)).status, role ? 403 : 401);
    assert.equal((await f.route.DELETE(f.request(role, undefined, "DELETE"))).status, role ? 403 : 401);
  }
  assert.equal((await f.route.POST(f.request("owner", { action: "connect", apiKey: originalKey }, "POST", { origin: "https://evil.test" }))).status, 403);
  assert.equal((await f.route.POST(f.request("owner", { action: "connect", apiKey: originalKey }, "POST", { "x-printine-request": "" }))).status, 403);
  assert.equal(f.state.calls.length, 0);
});

test("verification rejects a different App identity and replacement preserves the product isolation workflow", async t => {
  const f = fixture(t);
  await f.connect();
  f.db.exec(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,title,slug,status,created_at,updated_at)
    VALUES('connected','model','full_custom','model_one',1,'Connected','connected','published',1,1);
    INSERT INTO store_products(id,source_kind,customization_mode,title,slug,status,created_at,updated_at)
    VALUES('manual','manual','standard','Manual','manual','published',1,1)`);
  f.state.data.appId = "app_two";
  f.state.data.environment = "live";
  const verified = await f.route.POST(f.request("owner", { action: "verify" }));
  assert.equal(verified.status, 409);
  assert.equal(f.db.prepare("SELECT app_id FROM printine_connection").get().app_id, "app_one");
  const replacement = await f.connect(replacementKey);
  assert.equal(replacement.status, 200);
  assert.equal((await replacement.json()).environment, "live");
  assert.equal(f.db.prepare("SELECT status FROM store_products WHERE id='connected'").get().status, "draft");
  assert.equal(f.db.prepare("SELECT status FROM store_products WHERE id='manual'").get().status, "published");
});
