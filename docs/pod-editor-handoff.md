# POD editor handoff

## Large design saves (2026-10-10)

The storefront uses the official `@printine/designer@0.1.11` package. Its `DesignerSaveInput.previewBlob` supplies the already composed cover; the host uploads that image directly rather than creating a second hidden Fabric renderer. The renderer remains a fallback if a valid SDK preview is unavailable. No package patch is required. Other saved design angles continue through the existing per-view gallery flow.

Large draft PUTs use native gzip, with an 8 MiB encoded limit and a 32 MiB editable document limit. The server also bounds decompression, keeps every vector path and transform, validates the owner, revision, App/environment, pinned Model and placements, and imports only official raster clipart originals into the owner's private library without recompression, using the same 10 MiB original-image limit as user uploads. `?response=summary` returns only the saved ID/revision; older callers retain their full response. Draft and preview preparation run concurrently, with visible saving progress.

Checkout freezes the actual owned design and original image bytes. Large designs are staged locally by digest, then uploaded through the unified Gateway's `PUT /v1/orders/design-assets/{sha256}` before the order POST. Each order item contains either the inline design or `{asset_id, design_sha256}` in `design_snapshot_reference`. The upload uses the frozen order snapshot, never a later draft. Retries preserve the same order key, digest and private asset receipt. Original artwork manifests use that same digest. Sandbox/Live, funding and production approval gates are unchanged.

Focused checks: `node --test tests/design-request.test.mjs tests/design-documents.test.mjs tests/customization-gallery.test.mjs tests/cloudflare-database.test.mjs`; actual workerd/SQLite document persistence: `node scripts/smoke-design-save.workerd.mjs`. The cross-service checkout, exact original bytes, staff/factory hydration and isolation checks live in Fulfillment Center's `tests/platform-integration.test.ts`.


For the near-term checkout scope and later service ownership, see [Full Custom order milestone](full-custom-order-milestone.md).

**Shop integration status, 2026-10-03:** Full Custom customers can choose a priced variant, open the same `@printine/designer@0.1.6` package used by Designer Center, edit the published Model's printable areas, upload private images, save a local draft, and reopen it. This does **not** create a Gateway Design Session, submit a production render, put a POD item in the cart, or create a Printine order.

## Implemented path

1. `/products/printine/[id]` sends the selected local `productId` and `variantId` to `/customize/[productId]?variant=...`.
2. `lib/server/customization.ts` checks the published store product, active priced variant, App/environment, pinned Model ID/version, source variant ID, Manifest shape and printable areas. It converts placements and views to the package's `BasePlate`. Model images and masks pass through the server asset route; the App key never reaches the browser.
3. `components/FullCustomDesigner.tsx` mounts the package only in the browser, passing `basePlate`, `productInfo`, `initialDesignData`, host image adapters and `onSave`.
4. `POST /api/store/customizations` creates or resumes an owner-scoped draft. `PUT /api/store/customizations/:id` saves package `design_data` with optimistic revision and rechecks the current pinned source. `GET/POST /api/store/customization-images` and `GET /api/store/customization-images/:id` form a private local image library.
5. Drafts and image bytes live in this shop's SQLite file. Guest ownership uses an `HttpOnly` cookie; account ownership uses the customer ID. A guest draft is not merged on login.

The saved design reference contains `schemaVersion`, `modelId`, `modelVersion`, local `variantId`, `sourceVariantId`, placement-keyed `design_data`, and optional `background_customized` / `is_partially_customized`. It is **shop-local draft data**, not a Gateway production reference. The package receives the local variant ID as its `productId`; do not send that value as a legacy Printine SKU.

## Work for the POD editor and order phase

1. **Durable artwork delivery.** Replace private SQLite image URLs with a customer-scoped, durable HTTPS asset flow. Define what original, display and thumbnail forms are retained, how a revoked customer session affects an existing order, and how each placement's Fabric objects become production artwork. The Gateway Design Session's `artwork_url` must be publicly fetchable HTTPS by the service; current `/api/store/customization-images/:id` is private and unsuitable.
2. **Gateway Design Session.** Define/create a session for the pinned Model/version and source variant with `designs:write` and an idempotency key. Map draft revisions to Gateway `base_revision`; resolve conflicts and stale Model versions. Keep the App key server-side and bind the session to the shop customer or guest owner.
3. **Visual proof and previews.** Decide how the package's `onRenderPreview` and final render should call Render via the Gateway, store versioned output, and show each printable view. Test actual authenticated output against the same pinned Manifest, including empty and selected printable areas, before accepting visual parity. The in-editor preview currently uses the package's local mapping only.
4. **POD cart and order snapshot.** Add a finished design reference, Model/version, source variant, local SKU/price and immutable artwork/preview snapshot to a cart line. Define shipping/production quote, payment boundary, `/v1/orders` submission, idempotency, status reconciliation, retries and cancellations. The present demo checkout accepts Manual products only.
5. **Customer lifecycle.** Decide whether guest drafts transfer into an account and how edits, deletion, retention and order-time access to private assets work. Move from single-node SQLite to the chosen production database/object store before multi-instance deployment.

## Verification already performed

- The shop's production build and TypeScript check passed after mounting the package.
- In the local browser, the seven printable areas of the pinned hat Model, editable text, local preview, Save and reopen/restore worked. Test text and the generated upload were removed afterward.
- A generated 1-pixel PNG uploaded through the new API, the owner could read/list it, and another browser without the owner cookie received 404. This tests local privacy only; it does not prove Gateway artwork or production rendering.

See [printine-developer-center-integration.md](printine-developer-center-integration.md) for the Gateway and catalog contracts.
