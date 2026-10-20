# Printine Developer Center connection

**Status (2026-10-04): App key verification, catalog, Full Custom drafts and frozen orders are implemented. Sandbox account reads, POD submission and signed fulfillment Webhooks are now implemented locally; production design sessions, trusted renders and live execution remain later phases.** See [Sandbox fulfillment](sandbox-fulfillment.md) and [product-data-model.md](product-data-model.md).

For the concrete POD editor follow-up and acceptance boundary, see [pod-editor-handoff.md](pod-editor-handoff.md).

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
| Model manifest and assets | `GET /v1/models/{id}/manifest?version=…` and `/assets/{assetId}/{filename}?version=…`; `models:read` | Pins geometry, placements and published assets to an explicit version for the embedded editor. Assets are proxied through the shop server. |
| Approved design works | `GET /v1/design-products`, `GET /v1/design-products/{id}`, `GET /v1/design-products/{id}/preview`; `designs:read` | Import work ID, revision, Model ID, title and `easy_customize`/`ready_to_buy` mode. Current contract does not expose a sellable variant set or a pinned revision preview. |
| Model binding | `POST /v1/bindings`; `designs:write` | Separate integration contract; not used as the storefront's mutable product database. Read/update/delete lifecycle is still needed before relying on it for replacement. |
| Design sessions / render | `POST /v1/design-sessions`, `GET/PUT /v1/design-sessions/{id}`, `POST /v1/render` | Future POD editor handoff. Requires versioned design, artwork and durable output decisions. |
| Sandbox orders and account | `/v1/orders`, `/v1/fulfillment/balance`, `/v1/fulfillment/transactions` | Staff-created development account and explicit App binding required. No production charge or execution; see sandbox-fulfillment.md. |

The local sibling projects have the currently implemented code and API description: Developer Center `apps/developer/public/openapi.json` and `docs/DESIGN_PRODUCTS.md`, Gateway `src/policy.ts` and `src/routing.ts`, Mockup `worker/public.ts`, and Designer Center `worker/distribution.ts`. Recheck live deployments and the chosen App's scopes before production use. The published API description is [developers.printine.dev/openapi.json](https://developers.printine.dev/openapi.json).

## Full Custom editor in this shop

The published Model product's **Customize** button carries its local product and selected local variant ID to `/customize/{productId}?variant={variantId}`. The server resolves the active, priced variant, verifies the connected App and environment, reads the pinned `/v1/models/{modelId}/manifest?version={sourceVersion}`, and checks the source variant ID against the Manifest. The page mounts `@printine/pod-editor@0.1.11` in the browser with the same Manifest-to-BasePlate mapping used by Designer Center. The browser receives Model assets through `/api/store/customization-model-assets/...`; the App key stays on the server. The Model source, version, variant mapping and printable-area IDs are checked again when saving.

`POST /api/store/customizations` creates or resumes a shop-local draft for the signed-in customer or a guest cookie; `PUT /api/store/customizations/{id}` saves the package's `design_data`, optional background settings and a revision. Saves use an optimistic revision check, a 32 MiB editable document limit with bounded gzip uploads, known printable-area IDs and basic Fabric object validation. The editor can upload JPEG, PNG or WebP images (up to 10 MB each) to a private, owner-scoped SQLite library through `/api/store/customization-images`. The same draft restores when reopened. Guest drafts are tied to this browser's cookie, which expires after 30 days; customer drafts are tied to their account. This is a local editing prototype, not a transferable Printine production design.

The former shop at `website/printine/apps/client` linked `/design/{legacyVariantId}?model={legacyBasePlateId}` and mounted `@printine/pod-editor`. That package calls the legacy `products/variant/{id}` and `base-plates/{id}` APIs and saves through the legacy design API. Its IDs and API shape are not the Gateway Model/variant IDs stored here, so linking the current product to that route would be incorrect. Designer Center's `/products/{productWorkId}/editor` is authenticated for a designer-owned Product Work, not a customer session.

Gateway Design Sessions are the next persistence boundary: `POST /v1/design-sessions` requires `designs:write`, an idempotency key, a published Model ID/version and a public HTTPS `artwork_url`; subsequent writes require `base_revision`. The new customer image URLs are private and local to this shop. They are not valid public artwork URLs for the Gateway. Before POD checkout, the POD editor team must add durable HTTPS artwork delivery, a customer-scoped Design Session, rendered previews and a versioned production reference. Never expose the connected App key to the browser or treat the local variant ID as a legacy Printine variant ID.

## Implementation status and next contract decisions

The admin's product library stores the three source kinds in one table. Model products are Full Custom; design works retain their API mode; manual products are standard commerce. The product editor persists store SKU, price, compare-at price, variant status, image, SEO, tags and organization. A Model replacement transaction clears every old option, mapping, SKU and price. Imported records start as drafts and require prices before publishing. Storefront customers can now edit and resume a local Full Custom draft. POD cart, checkout, order submission and fulfillment are still absent. See the migration boundary in [product-data-model.md](product-data-model.md).

The next implementation needs these agreements between the store and Developer Center/Gateway teams:

1. **Design work variants and revision pinning.** The design detail returns a revision and mode, but no complete sellable SKU/variant set or historical preview URL. Define a versioned work snapshot, variant mapping and how an App retrieves a pinned revision after a new approval.
2. **Consumer design handoff.** The browser editor and local draft are connected. Full Custom and Easy Customize still need durable public artwork, Gateway Design Session reconciliation, customer-scoped references, server-rendered previews and a final production reference. Preserve local product/variant IDs and the pinned Model/version during this handoff.
3. **Revocation and existing orders.** New listings should fail closed when a Model or design work is unavailable. Agree on an event or polling mechanism and what artifacts may be retained to fulfill already paid orders.
4. **Bindings lifecycle.** Decide read/update/delete semantics when a merchant changes Model, variants or store product. A create-only binding endpoint is insufficient as the sole source of truth.
5. **Commerce phase.** Define order request, idempotency, source snapshot, shipping and fulfillment quote, webhook status reconciliation, retries and cancellation. Payment is a storefront responsibility; a successful import does not submit a production order.

`pnpm smoke:printine` uses an isolated fake Gateway to verify the local integration and database behavior. It does not prove that an App with real production permissions exists or that `/v1/orders` works. Use a dedicated sandbox App for the next end-to-end test.

## Model metadata used in Admin → Products

The editor reads the connected App's `GET /v1/models/{id}` through the Gateway to show the pinned published Model's `specs`, `attributes`, `material`, `productionProcess`, production day range, and `variants[].packaging`. Package measurements use cm, g and cm³. Published packaging and production days are **initial values** for store-owned `model_presentation_json`; published attributes, material, and process preset the store-owned `product_attributes_json` list. Merchant edits do not write back to Printine. The Gateway/OpenAPI should document these published fields and preserve them in the response. The store checks `publishedVersion` before displaying the data; it does not silently show a newer Model under an older local variant mapping.

For a Model product, the store treats the public `variants[].salePrice` and `saleCurrency` as its source cost. The Gateway/OpenAPI should document and pass through both fields, including null prices and their currency. This is distinct from Mockup’s private `costPrice` (Mockup’s own procurement cost), which must remain excluded. The store keeps its merchant selling prices independently in USD; no conversion is implied. See [product-data-model.md](product-data-model.md) for the exact display and version rules.


### Approved design work reference details

For an App-owned design work, Admin now validates the saved work ID/revision/mode/model ID with `GET /v1/design-products/{id}`, then reads that associated model through `GET /v1/models/{modelId}` using the same App and environment. It requires `designs:read` and `models:read`. Options, public model supply price, packaging, material/process and production estimates are clearly marked as current model reference data. Store-owned attributes, packaging and production time can be saved; copied reference values record model ID, published version and read time. Customer pages use saved display values without this additional model request, and private `costPrice` never enters the response.

This is not a design-work sellable variant integration. The public work DTO still lacks frozen `modelVersion`, work variant → model variant mapping, historical approved revision retrieval and an opaque production reference. A Default local SKU remains unbound even when its current associated model has one variant. Model reference prices also do not establish any design license/royalty charge. Ready to Buy production checkout and Easy Customize customer editing remain pending those contracts. See the Design work section in [product-data-model.md](product-data-model.md).
