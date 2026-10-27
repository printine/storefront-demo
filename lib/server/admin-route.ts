import type { NextRequest } from "next/server";
import { adminDemoReadContext, DEMO_READ_ONLY_MESSAGE, DEMO_TOKEN_PREFIX, readAdminDemoSession } from "./admin-demo-session";
import { demoCustomer, demoOrder } from "./admin-demo-data";

const cookieName = "printine_admin_session";
type Handler<Args extends unknown[]> = (request: NextRequest, ...args: Args) => Response | Promise<Response>;
type ReadPolicy = "catalog" | "identity" | "customers" | "customer" | "connection" | "google" | "stripe";

function policyFor(path: string): ReadPolicy | null {
  if (/^\/api\/admin\/(me|profile)$/.test(path)) return "identity";
  if (path === "/api/admin/customers") return "customers";
  if (/^\/api\/admin\/customers\/[^/]+$/.test(path)) return "customer";
  if (path === "/api/admin/printine/connection") return "connection";
  if (path === "/api/admin/settings/google") return "google";
  if (path === "/api/admin/settings/stripe") return "stripe";
  if (/^\/api\/admin\/(products|categories|collections|menus|pages)(\/[^/]+)?$/.test(path) ||
    /^\/api\/admin\/products\/[^/]+\/(cover|media|model-details)$/.test(path) ||
    /^\/api\/admin\/product-media\/[^/]+\/[^/]+$/.test(path) ||
    /^\/api\/admin\/printine\/images\/(model|design_product)\/[^/]+$/.test(path) ||
    /^\/api\/admin\/(catalog-products\/search|orders\/summary|shipping|settings\/editor-colors)$/.test(path)) return "catalog";
  return null;
}

function demoJson(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store", "Vary": "Cookie", "X-Content-Type-Options": "nosniff" } });
}

async function redactResponse(response: Response, policy: ReadPolicy): Promise<Response> {
  if (!response.ok) return demoJson({ error: "This information is unavailable in the read-only demo." }, response.status);
  if (policy === "catalog" || policy === "identity") {
    // Only reviewed catalog/identity reads can pass through, including product images.
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "private, no-store"); headers.set("Vary", "Cookie");
    return new Response(response.body, { status: response.status, headers });
  }
  const data = await response.json();
  if (policy === "customers") return demoJson({ customers: data.customers.map(demoCustomer) });
  if (policy === "customer") return demoJson({ customer: demoCustomer(data.customer), orders: data.orders.map(demoOrder) });
  if (policy === "connection") return demoJson({ connected: data.connected, apiBaseUrl: "https://api.printine.dev",
    ...(data.connected ? { appId: "Hidden in demo", workspaceId: "Hidden in demo", keySuffix: "hidden", environment: data.environment,
      scopes: data.scopes, verifiedAt: data.verifiedAt } : {}) });
  if (policy === "google") return demoJson({ enabled: data.enabled, ready: data.ready, clientId: data.clientId ? "Hidden in demo" : "",
    clientSecretHint: data.clientSecretHint ? "Hidden in demo" : null, redirectUri: data.redirectUri, updatedAt: data.updatedAt });
  return demoJson({ enabled: data.enabled, ready: data.ready, secretKeyHint: data.secretKeyHint ? "Hidden in demo" : null,
    webhookSecretHint: data.webhookSecretHint ? "Hidden in demo" : null, webhookUrl: data.webhookUrl, updatedAt: data.updatedAt });
}

/** Keep the real admin behavior intact; demo visitors get only reviewed, projected reads. */
export function adminRoute<Args extends unknown[]>(handler: Handler<Args>): Handler<Args> {
  return (request, ...args) => {
    const token = request?.cookies?.get(cookieName)?.value;
    if (!token?.startsWith(DEMO_TOKEN_PREFIX)) {
      const path = request?.nextUrl?.pathname?.replace(/\/$/, "");
      if (path && ['POST','PUT','DELETE'].includes(request.method) && ['/api/admin/printine/connection','/api/admin/settings/google','/api/admin/settings/stripe','/api/admin/settings/email','/api/admin/printine/webhooks','/api/admin/printine/fulfillment','/api/admin/settings/credentials/migrate','/api/admin/settings/turnstile'].includes(path)) {
        return import('./credential-reauth').then(async ({credentialMutationScope,guardCredentialMutation}) => {
          const scope=credentialMutationScope(request);const blocked=scope?await guardCredentialMutation(request,scope):null;
          return blocked??handler(request,...args);
        }).catch(()=>demoJson({error:'Credential verification is unavailable.'},503));
      }
      return handler(request, ...args);
    }
    if (!readAdminDemoSession(token)) return demoJson({ error: "Sign in required." }, 401);
    // This existing POST is a bounded, local catalog query, not a mutation.
    const catalogSearch = request.method === "POST" && request.nextUrl.pathname === "/api/admin/catalog-products/search";
    if (request.method !== "GET" && request.method !== "HEAD" && !catalogSearch) return demoJson({ error: DEMO_READ_ONLY_MESSAGE, code: "ADMIN_DEMO_READ_ONLY" }, 403);
    const policy = policyFor(request.nextUrl.pathname.replace(/\/$/, ""));
    if (!policy) return demoJson({ error: "Private files, account balances and synchronization are unavailable in the public demo.", code: "ADMIN_DEMO_PRIVATE" }, 403);
    // Raw email/phone searches would turn a masked list into an identity oracle.
    if ((policy === "customers" || policy === "customer") && request.nextUrl.searchParams.has("q")) return demoJson({ error: "Search the masked customer names shown in the demo." }, 403);
    return adminDemoReadContext.run(request.method, async () => {
      try { return await redactResponse(await handler(request, ...args), policy); }
      catch { return demoJson({ error: "This information is unavailable in the read-only demo." }, 500); }
    });
  };
}
