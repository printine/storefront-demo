# Printine Developer Center connection

**Status (2026-09-27): App key verification, remote catalog browsing, unified local product records, merchant SKU/price editing, and basic storefront display are implemented. Consumer POD editing and real Printine orders are later phases.** Read [product-data-model.md](product-data-model.md) for the exact three-source product schema, API, migration and replacement rules.

## Responsibility split

Developer Center owns Workspace, App, API keys, scopes and environment. The storefront server holds an encrypted App key and calls the Printine Gateway; browser code never receives that key. The Gateway/Printine services own published Models, their option IDs and versions, and approved design works. The store owns local product ID, title, description, category/collection assignment, store SKU, retail price and publication state. These values must not be confused with fulfillment price or a Printine SKU.

```mermaid
flowchart LR
  Merchant[Merchant admin] --> Store[Store Node server and SQLite]
  Shopper[Shopper] --> Store
  Store -->|App Bearer key| Gateway[Printine Gateway]
  Center[Developer Center] -->|App and scopes| Gateway
  Gateway --> Models[Published Models]
  Gateway --> Designs[Approved design works]
```

## Connection and security

In **Admin → Settings → Printine Developer Center**, an owner/admin pastes an App API key. The store calls `GET /v1/key-info` with that Bearer key and records App ID, Workspace ID, environment, scopes, verification time and encrypted key. A failed validation leaves the prior connection intact. `models:read` permits Model browsing; `designs:read` permits design-work browsing. The browser sees only key suffix and connection metadata. The key is encrypted with AES-256-GCM using `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` (32 bytes, hex or base64), or a local `<PRINTINE_DB_PATH>.credentials.key` file with mode `0600`. Back up SQLite and this key together. Never put either secret in `NEXT_PUBLIC_*` or source control. `PRINTINE_API_BASE_URL` defaults to `https://api.printine.dev`; only loopback HTTP is permitted for local development.

`GET /v1/models` and `GET /v1/design-products` are paged and searched from the admin server. Detail is fetched again at import. Images are proxied through server routes; the Bearer key is never embedded in image URLs. Published Printine products are revalidated when shown on the storefront and when their images are requested. App/environment changes return imported products to draft. An inaccessible or changed source is hidden from published listings until reviewed.

## Relevant Gateway contracts

| Capability | Endpoint / scope | Store use and present limit |
| --- | --- | --- |
| App key introspection | `GET /v1/key-info` | Verifies App identity, environment and scopes. |
| Published Models | `GET /v1/models`, `GET /v1/models/{id}`, `GET /v1/models/{id}/cover`; `models:read` | Import title, description and published version. Import actual variant IDs and options only when the Gateway provides them. A Model with no variants gets one local Default store SKU with no Printine variant ID. Gateway does not supply retail price or store SKU. |
| Model manifest | `GET /v1/models/{id}/manifest?version=…`; `models:read` | Future POD/editor integration can pin geometry and placements to an explicit version. |
| Approved design works | `GET /v1/design-products`, `GET /v1/design-products/{id}`, `GET /v1/design-products/{id}/preview`; `designs:read` | Import work ID, revision, Model ID, title and `easy_customize`/`ready_to_buy` mode. Current contract does not expose a sellable variant set or a pinned revision preview. |
| Model binding | `POST /v1/bindings`; `designs:write` | Separate integration contract; not used as the storefront's mutable product database. Read/update/delete lifecycle is still needed before relying on it for replacement. |
| Design sessions / render | `POST /v1/design-sessions`, `GET/PUT /v1/design-sessions/{id}`, `POST /v1/render` | Future POD editor handoff. Requires versioned design, artwork and durable output decisions. |
| Production orders | `/v1/orders` reserved | Gateway route is not configured for a live store order flow. Do not treat this demo's checkout as production fulfillment. |

The local sibling projects have the currently implemented code and API description: Developer Center `apps/developer/public/openapi.json` and `docs/DESIGN_PRODUCTS.md`, Gateway `src/policy.ts` and `src/routing.ts`, Mockup `worker/public.ts`, and Designer Center `worker/distribution.ts`. Recheck live deployments and the chosen App's scopes before production use. The published API description is [developers.printine.dev/openapi.json](https://developers.printine.dev/openapi.json).

## Implementation status and next contract decisions

The admin's product library now stores the three source kinds in one table. Model products are Full Custom; design works retain their API mode; manual products are standard commerce. The editor persists store SKU, price, compare-at price, variant status, image, SEO, tags and organization. A Model replacement transaction clears every old option, mapping, SKU and price. Imported records start as drafts and require prices before publishing. Details appear on the storefront, but the POD editor and live checkout are intentionally absent. The original `lib/catalog.ts` showcase and browser-local checkout are legacy demo fixtures; see the migration boundary in [product-data-model.md](product-data-model.md).

The next implementation needs these agreements between the store and Developer Center/Gateway teams:

1. **Design work variants and revision pinning.** The design detail returns a revision and mode, but no complete sellable SKU/variant set or historical preview URL. Define a versioned work snapshot, variant mapping and how an App retrieves a pinned revision after a new approval.
2. **Consumer editor handoff.** Full Custom and Easy Customize need a customer-scoped design session, editor authentication, artwork/preview persistence and a final production reference. The POD editor team will provide the browser integration; the store must keep stable product/variant IDs and version references.
3. **Revocation and existing orders.** New listings should fail closed when a Model or design work is unavailable. Agree on an event or polling mechanism and what artifacts may be retained to fulfill already paid orders.
4. **Bindings lifecycle.** Decide read/update/delete semantics when a merchant changes Model, variants or store product. A create-only binding endpoint is insufficient as the sole source of truth.
5. **Commerce phase.** Define order request, idempotency, source snapshot, shipping and fulfillment quote, webhook status reconciliation, retries and cancellation. Payment is a storefront responsibility; a successful import does not submit a production order.

`pnpm smoke:printine` uses an isolated fake Gateway to verify the local integration and database behavior. It does not prove that an App with real production permissions exists or that `/v1/orders` works. Use a dedicated sandbox App for the next end-to-end test.

## Model metadata used in Admin → Products

The editor reads the connected App's `GET /v1/models/{id}` through the Gateway to show the pinned published Model's `specs`, `attributes`, `material`, `productionProcess`, production day range, and `variants[].packaging`. Package measurements use cm, g and cm³. Published packaging and production days are **initial values** for store-owned `model_presentation_json`; published attributes, material, and process preset the store-owned `product_attributes_json` list. Merchant edits do not write back to Printine. The Gateway/OpenAPI should document these published fields and preserve them in the response. The store checks `publishedVersion` before displaying the data; it does not silently show a newer Model under an older local variant mapping.

For a Model product, the store treats the public `variants[].salePrice` and `saleCurrency` as its source cost. The Gateway/OpenAPI should document and pass through both fields, including null prices and their currency. This is distinct from Mockup’s private `costPrice` (Mockup’s own procurement cost), which must remain excluded. The store keeps its merchant selling prices independently in USD; no conversion is implied. See [product-data-model.md](product-data-model.md) for the exact display and version rules.
