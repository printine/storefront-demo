import type { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { customerFromRequest } from "./auth";
import { customizationOwners, type CustomizationOwner } from "./customization-drafts";
import { apiBaseUrl, connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { getDb } from "./db";

const PREFIX = "/api/v1/editor/";
const MAX_FILE = 25 * 1024 * 1024, MAX_LIST = 16 * 1024 * 1024;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export class EditorAssetError extends Error {
  constructor(message: string, public status = 400, public code = "EDITOR_ASSETS_ERROR", public requestId?: string) { super(message); }
}
export function editorAssetsShopOrigin() {
  try {
    const url = new URL(process.env.STORE_PUBLIC_ORIGIN || "");
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("Invalid shop origin");
    return url.origin;
  } catch { throw new EditorAssetError("Configure STORE_PUBLIC_ORIGIN with this shop's exact HTTPS origin (or loopback origin for local development).", 503, "ASSETS_SHOP_ORIGIN_REQUIRED"); }
}
export const cleanAssetRequestId = (value: unknown) => typeof value === "string" && /^(?:req_[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(value) ? value : undefined;

/** The same finite public surface as Gateway, with opaque generated filenames only. */
export function editorAssetPath(parts: string[], query: URLSearchParams) {
  if (parts.some(part => !/^[A-Za-z0-9_.-]{1,140}$/.test(part) || part === "." || part === "..")) throw new EditorAssetError("Unknown editor asset path.", 404);
  const [kind, id, action, filename] = parts;
  const list = parts.length === 1 && ["fonts", "shapes", "clipart-categories", "cliparts"].includes(kind);
  const image = parts.length === 4 && /^[A-Za-z0-9_-]+$/.test(id) &&
    ((["shapes", "cliparts"].includes(kind) && ["file", "thumbnail"].includes(action)) || kind === "clipart-categories" && action === "thumbnail") &&
    new RegExp(`^${action === "thumbnail" ? "thumbnail" : "asset"}\\.(svg|png|jpe?g|webp|gif)$`).test(filename) &&
    !(kind === "shapes" && action === "file" && filename !== "asset.svg");
  const font = parts.length === 6 && kind === "fonts" && /^[A-Za-z0-9_-]+$/.test(id) && action === "variants" &&
    /^[A-Za-z0-9_-]+$/.test(parts[3]) && parts[4] === "file" && /^font\.(woff2?|ttf|ttc|otf)$/.test(parts[5]);
  if (!list && !image && !font) throw new EditorAssetError("Unknown editor asset path.", 404);
  const allowed = list ? ["page", "limit", "search", ...(kind === "cliparts" ? ["category_id"] : [])] : ["v"];
  for (const key of query.keys()) if (!allowed.includes(key) || query.getAll(key).length !== 1) throw new EditorAssetError("Unsupported or repeated editor asset query.");
  if (list) {
    for (const [key, max] of [["page", 10000], ["limit", 100]] as const) {
      const value = query.get(key);
      if (value !== null && (!/^[1-9]\d{0,5}$/.test(value) || Number(value) > max)) throw new EditorAssetError(`Invalid ${key}.`);
    }
    const search = query.get("search");
    if (search !== null && (search.length > 100 || /[\x00-\x1f\x7f]/.test(search))) throw new EditorAssetError("Search must contain at most 100 printable characters.");
    const category = query.get("category_id");
    if (category !== null && (category.length > 140 || category && !/^[A-Za-z0-9_-]+$/.test(category))) throw new EditorAssetError("Invalid category_id.");
  } else if (!/^[a-f0-9]{64}$/.test(query.get("v") ?? "")) throw new EditorAssetError("Use the current asset URL with its original v reference.", 400);
  return { path: PREFIX + parts.join("/"), type: list ? "list" : font ? "font" : "image", kind } as const;
}

export function gatewayAssetUrl(value: unknown, shopOrigin: string) {
  if (typeof value !== "string") throw new EditorAssetError("Invalid public asset URL from Gateway.", 502);
  let url: URL;
  try { url = new URL(value); } catch { throw new EditorAssetError("Invalid public asset URL from Gateway.", 502); }
  if (url.origin !== apiBaseUrl() || url.username || url.password || url.hash || !url.pathname.startsWith(PREFIX)) throw new EditorAssetError("Gateway returned an unsupported public asset URL.", 502);
  let route;
  try { route = editorAssetPath(url.pathname.slice(PREFIX.length).split("/"), url.searchParams); }
  catch { throw new EditorAssetError("Gateway returned an invalid public file reference.", 502); }
  if (route.type === "list") throw new EditorAssetError("Gateway returned a catalog URL instead of a file.", 502);
  return new URL(url.pathname + url.search, shopOrigin).href;
}

const pick = (row: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter(key => key in row).map(key => [key, row[key]]));
export function mapEditorAssetList(value: unknown, kind: string, origin: string) {
  if (!record(value) || value.success !== true || !Array.isArray(value.data)) throw new EditorAssetError("Gateway returned an invalid editor catalog.", 502);
  const rows = (input: unknown, map: (row: Record<string, unknown>) => unknown) => {
    if (!Array.isArray(input) || input.some(row => !record(row))) throw new EditorAssetError("Gateway returned invalid catalog entries.", 502);
    return input.map(row => map(row as Record<string, unknown>));
  };
  const url = (row: Record<string, unknown>, key: string, nullable = false) => nullable && row[key] === null ? null : gatewayAssetUrl(row[key], origin);
  const image = (row: Record<string, unknown>) => ({ ...pick(row, ["id", "name", "tags", "category"]), asset_url: url(row, "asset_url"),
    ...(row.thumbnail_url !== undefined ? { thumbnail_url: url(row, "thumbnail_url", true) } : {}) });
  const data = rows(value.data, row => kind === "fonts" ? { ...pick(row, ["id", "name", "slug", "preview_text"]),
    variants: rows(row.variants, variant => ({ ...pick(variant, ["id", "name", "weight", "style", "format"]), url: url(variant, "url") })) }
    : kind === "clipart-categories" ? { ...pick(row, ["id", "name", "slug"]), thumbnail_url: url(row, "thumbnail_url", true), cliparts: rows(row.cliparts, image) } : image(row));
  let pagination;
  if (value.pagination !== undefined) {
    const p = value.pagination;
    if (!record(p) || ![p.page, p.total, p.total_pages].every(Number.isSafeInteger) || Number(p.page) < 1 || Number(p.total) < 0 || Number(p.total_pages) < 1 ||
      p.limit !== undefined && (!Number.isSafeInteger(p.limit) || Number(p.limit) < 1 || Number(p.limit) > 100)) throw new EditorAssetError("Gateway returned invalid catalog pagination.", 502);
    pagination = pick(p, ["page", "limit", "total", "total_pages"]);
  }
  return { success: true, data, ...(pagination ? { pagination } : {}) };
}

/** Requires an owned, currently published Full Custom editing context, not merely a syntactically valid guest cookie. */
export function editorAssetOwner(owners: CustomizationOwner[]) {
  const db = getDb(), connection = connectionStatus();
  if (!connection.connected) throw new EditorAssetError("Connect an App key in Admin → Settings → Printine before opening the asset library.", 409, "PRINTINE_NOT_CONNECTED");
  if (!connection.scopes?.includes("assets:read")) throw new EditorAssetError("This App key needs assets:read. In Developer Center, Rotate with POD editor assets selected, then update the shop key. Rotation immediately revokes the old environment key.", 403, "ASSETS_SCOPE_REQUIRED");
  for (const owner of owners) {
    const valid = db.prepare(`SELECT 1 FROM customization_drafts d JOIN store_products p ON p.id=d.product_id
      JOIN store_product_variants v ON v.product_id=p.id AND v.id=d.variant_id
      WHERE d.owner_kind=? AND d.owner_id=? AND p.status='published' AND p.source_kind='model' AND p.customization_mode='full_custom'
      AND v.status='active' AND v.price_cents IS NOT NULL AND d.model_id=p.source_id AND d.model_version>0 AND d.model_version<=p.source_version
      AND d.app_id=p.source_app_id AND d.environment=p.source_environment AND d.app_id=? AND d.environment=? LIMIT 1`)
      .get(owner.kind, owner.id, connection.appId!, connection.environment!);
    if (valid) return owner;
  }
  throw new EditorAssetError("Reopen a published product's editor to start a valid customer or guest design session.", 401, "EDITOR_SESSION_REQUIRED");
}

const buckets = new WeakMap<ReturnType<typeof getDb>, Map<string, { start: number; count: number }>>();
function rateLimit(owner: CustomizationOwner, file: boolean) {
  const db = getDb(), now = Date.now(); let map = buckets.get(db);
  if (!map) { map = new Map(); buckets.set(db, map); }
  for (const [key, bucket] of map) if (now - bucket.start >= 60000) map.delete(key);
  const scope = file ? "files" : "lists";
  const keys = [[`${scope}:shop`, file ? 900 : 180], [`${scope}:${owner.kind}:${owner.id}`, file ? 240 : 30]] as const;
  if (map.size >= 2048 && !map.has(keys[1][0])) throw new EditorAssetError("The editor asset library is busy. Try again in a minute.", 429, "ASSETS_RATE_LIMITED");
  if (keys.some(([key, limit]) => (map!.get(key)?.count ?? 0) >= limit)) throw new EditorAssetError("Too many asset requests. Try again in a minute.", 429, "ASSETS_RATE_LIMITED");
  for (const [key] of keys) { const bucket = map.get(key) ?? { start: now, count: 0 }; bucket.count++; map.set(key, bucket); }
}
type WaitingRead = { key: string; grant: () => void };
type ActiveReads = { total: number; owners: Map<string, number>; waiting: WaitingRead[] };
const activeReads = new WeakMap<ReturnType<typeof getDb>, ActiveReads>();
async function reserveAssetRead(owner: CustomizationOwner, signal: AbortSignal): Promise<() => void> {
  const db = getDb(), key = `${owner.kind}:${owner.id}`;
  let active = activeReads.get(db);
  if (!active) { active = { total: 0, owners: new Map(), waiting: [] }; activeReads.set(db, active); }
  const available = (id: string) => active.total < 24 && (active.owners.get(id) ?? 0) < 12;
  const pump = () => {
    for (;;) {
      const index = active.waiting.findIndex(waiter => available(waiter.key));
      if (index < 0) return;
      active.waiting.splice(index, 1)[0].grant();
    }
  };
  const permit = () => {
    active.total++; active.owners.set(key, (active.owners.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return; released = true; active.total--;
      const count = active.owners.get(key)! - 1;
      if (count) active.owners.set(key, count); else active.owners.delete(key);
      pump();
    };
  };
  if (signal.aborted) throw new EditorAssetError("Asset request cancelled.", 408);
  if (available(key)) return permit();
  if (active.waiting.length >= 128 || active.waiting.filter(waiter => waiter.key === key).length >= 64)
    throw new EditorAssetError("The editor asset library is busy. Retry after current files finish loading.", 429, "ASSETS_RATE_LIMITED");
  // Queue a normal grid/font-preview burst rather than permanently breaking its images with an immediate 429.
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", cancel); };
    const waiter: WaitingRead = { key, grant: () => { cleanup(); resolve(permit()); } };
    const remove = (cause: EditorAssetError) => {
      const index = active.waiting.indexOf(waiter);
      if (index < 0) return;
      active.waiting.splice(index, 1); cleanup(); reject(cause);
    };
    const cancel = () => remove(new EditorAssetError("Asset request cancelled.", 408));
    const timer = setTimeout(() => remove(new EditorAssetError("The editor asset library is busy. Try again shortly.", 429, "ASSETS_RATE_LIMITED")), 15000);
    active.waiting.push(waiter); signal.addEventListener("abort", cancel, { once: true });
  });
}
const connectionFingerprint = () => createHash("sha256").update(JSON.stringify(getDb().prepare("SELECT encrypted_key,app_id,workspace_id,environment FROM printine_connection WHERE id=1").get() ?? null)).digest("hex");
const queryPath = (path: string, search: string) => path + search;

export async function readGatewayEditorAsset(path: string) {
  const url = new URL(path, apiBaseUrl()), route = editorAssetPath(url.pathname.slice(PREFIX.length).split("/"), url.searchParams);
  if (url.origin !== apiBaseUrl() || !url.pathname.startsWith(PREFIX) || url.hash || url.username || url.password || route.type === "list") throw new EditorAssetError("Invalid public editor file.");
  if (!connectionStatus().scopes?.includes("assets:read")) throw new EditorAssetError("The connected App key needs assets:read.", 403, "ASSETS_SCOPE_REQUIRED");
  return printineRequest(queryPath(route.path, url.search), { method: "GET", redirect: "manual" });
}

function assetFailure(cause: unknown): Response {
  let message = "The editor asset service is unavailable. Try again later or contact the shop administrator.", status = 502, code = "ASSETS_UPSTREAM_ERROR", requestId: string | undefined;
  if (cause instanceof EditorAssetError) { ({ message, status, code, requestId } = cause); }
  else if (cause instanceof PrintineApiError) {
    if (cause.code && /^[A-Z][A-Z0-9_]{0,63}$/.test(cause.code)) code = cause.code;
    status = cause.status >= 400 && cause.status <= 599 ? cause.status : 502; requestId = cleanAssetRequestId(cause.requestId);
    if (status === 401) message = "The shop's App key was rejected or revoked. Ask the administrator to update it in Admin → Settings → Printine.";
    if (status === 403) message = "The App key cannot read public assets. Verify assets:read, App access and the connected environment in Developer Center.";
    if (status === 404) message = "This public asset was removed, disabled or replaced. Reload the asset library to obtain its current URL.";
    if (status === 503) message = "Gateway's editor asset service is not configured or temporarily unavailable. Ask the platform administrator to check its Designer binding and dedicated read credential.";
    if (status === 429) message = "The asset service is rate limited. Try again later.";
  }
  return Response.json({ data: null, error: { code, message }, ...(requestId ? { request_id: requestId } : {}) },
    { status, headers: { ...headers, ...(status === 429 ? { "Retry-After": "60" } : {}) } });
}

export async function proxyEditorAssets(request: NextRequest, parts: string[]) {
  let release: (() => void) | undefined, streaming = false, upstream: Response | undefined;
  try {
    if ([...request.headers.keys()].some(key => key.startsWith("x-printine-")))
      throw new EditorAssetError("Printine identity headers are not accepted by this shop proxy.", 403);
    if (request.headers.has("authorization")) {
      // Native identity is verified locally; browser callers keep using cookies.
      if (request.headers.has("origin") || request.headers.has("sec-fetch-site"))
        throw new EditorAssetError("Browser Bearer credentials are not accepted by this shop proxy.", 403);
      if (!customerFromRequest(request))
        throw new EditorAssetError("The App session is invalid or expired. Sign in again.", 401, "EDITOR_SESSION_REQUIRED");
    }
    if (request.method !== "GET") throw new EditorAssetError("Only GET is supported.", 405);
    const shopOrigin = editorAssetsShopOrigin();
    const configured = new URL(shopOrigin), host = request.headers.get("host");
    // NextRequest canonicalizes loopback IPs to localhost. Compare the preserved Host for that local-only case;
    // emitted links still use the deployment configuration, never Host or forwarded headers.
    const loopback = configured.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(configured.hostname) &&
      request.nextUrl.hostname === "localhost" && request.nextUrl.port === configured.port && host === configured.host;
    if (host && host !== configured.host || request.nextUrl.origin !== shopOrigin && !loopback)
      throw new EditorAssetError("This editor asset proxy serves only its configured shop origin.", 403);
    if (request.headers.get("sec-fetch-site") === "cross-site" || request.headers.get("origin") && request.headers.get("origin") !== shopOrigin)
      throw new EditorAssetError("Open the asset library from this shop's editor.", 403);
    const route = editorAssetPath(parts, request.nextUrl.searchParams);
    const owners = customizationOwners(request), owner = editorAssetOwner(owners);
    rateLimit(owner, route.type !== "list");
    release = await reserveAssetRead(owner, request.signal);
    editorAssetOwner(owners);
    const fingerprint = connectionFingerprint();
    // Never pass browser headers, credentials or identity hints to Gateway. Redirects cannot widen the fixed origin.
    upstream = await printineRequest(queryPath(route.path, request.nextUrl.search), { method: "GET", redirect: "manual", signal: request.signal });
    const assertConnection = () => { if (fingerprint !== connectionFingerprint()) throw new EditorAssetError("The shop's Printine connection changed. Reopen the editor.", 409); };
    assertConnection(); editorAssetOwner(owners);
    if (route.type === "list") {
      let length = 0;
      if (!upstream.body) throw new EditorAssetError("Gateway returned an empty catalog response.", 502);
      const body = upstream.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) {
        length += chunk.byteLength; if (length > MAX_LIST) throw new EditorAssetError("The public catalog response is too large. Use pagination.", 413); controller.enqueue(chunk);
      } }));
      const value: unknown = await new Response(body).json(); assertConnection(); editorAssetOwner(owners);
      return Response.json(mapEditorAssetList(value, route.kind, shopOrigin), { headers });
    }
    const mime = upstream.headers.get("content-type")?.split(";")[0].toLowerCase().trim();
    const extension = route.path.split(".").at(-1)!;
    const mimes: Record<string, string[]> = { png: ["image/png"], jpg: ["image/jpeg"], jpeg: ["image/jpeg"], webp: ["image/webp"], gif: ["image/gif"], svg: ["image/svg+xml"],
      woff: ["font/woff", "application/font-woff"], woff2: ["font/woff2"], ttf: ["font/ttf", "application/x-font-ttf"], ttc: ["font/collection"], otf: ["font/otf", "application/x-font-opentype", "application/vnd.ms-opentype"] };
    if (!upstream.body || !mime || !mimes[extension]?.includes(mime)) throw new EditorAssetError("Gateway returned a conflicting asset MIME type.", 502);
    if (Number(upstream.headers.get("content-length")) > MAX_FILE) { await upstream.body.cancel(); throw new EditorAssetError("Public editor files must be 25 MiB or smaller.", 413); }
    let size = 0;
    const reader = upstream.body.getReader(), finish = release;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) { finish(); controller.close(); return; }
          size += chunk.value.byteLength;
          if (size > MAX_FILE) throw new Error("Public editor file exceeds 25 MiB.");
          controller.enqueue(chunk.value);
        } catch (cause) { finish(); controller.error(cause); await reader.cancel(cause).catch(() => {}); }
      },
      cancel(reason) { finish(); return reader.cancel(reason); },
    });
    streaming = true;
    return new Response(body, { headers: { ...headers, "Content-Type": upstream.headers.get("content-type")!,
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
  } catch (cause) {
    if (upstream?.body && !upstream.body.locked) await upstream.body.cancel().catch(() => {});
    return assetFailure(cause);
  }
  finally { if (!streaming) release?.(); }
}
