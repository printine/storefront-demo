# POD editor handoff

## Easy Customize data handoff

See [Easy Customize product and editor data](easy-customize-handoff.md) for the
approved-template read contract, shared BasePlate mapping, fixed model facts,
shop resource proxy and the distinction between readable templates and valid
editable fields. The POD team owns mounting the Easy editor; saving and buying
Easy works are not enabled by this data-only handoff.

## Large design saves (2026-10-10)

The storefront uses the official `@printine/pod-editor@0.1.17` package. Its `DesignerSaveInput.previewBlob` supplies the already composed cover; the host uploads that image directly rather than creating a second hidden Fabric renderer. The renderer remains a fallback if a valid SDK preview is unavailable. No package patch is required. Full Custom fallback and additional-angle rendering opt into independent placement colors; Easy Customize keeps the SDK's existing default behavior. See [placement colors](full-custom-placement-colors.md). Other saved design angles continue through the existing per-view gallery flow.

Large draft PUTs use native gzip, with an 8 MiB encoded limit and a 32 MiB editable document limit. The server also bounds decompression, keeps every vector path and transform, validates the owner, revision, App/environment, pinned Model and placements, and imports only official raster clipart originals into the owner's private library without recompression, using the same 10 MiB original-image limit as user uploads. `?response=summary` returns only the saved ID/revision; older callers retain their full response. Draft and preview preparation run concurrently, with visible saving progress.

## Saved design gallery loading

Product galleries request `GET /api/store/customization-preview?response=summary` first. This response contains the owned draft/revision and available angle URLs, without the editable document or image BLOBs. Opening the product or switching sizes shows saved images without downloading the editable design, model context or renderer. **Load another view** generates one missing angle on demand; only legacy drafts without any cover generate a first preview automatically. Browsing and adding to the bag stay available during preview work. Compatible-size reuse also supports `POST /api/store/customizations?response=summary`, returning only the draft ID/revision and preview metadata; the editor's existing full response remains unchanged.

Customer-facing previews prioritize browsing and checkout speed; they are not production artwork. The official `PrintineSemiRenderer` bounds additional screen previews to a 768 px longest edge (never exceeding the previous 0.8 scale). Original vectors and design files remain intact. One renderer stays mounted across requested views, retaining its canvas and model-asset caches. A completed angle displays from a temporary object URL immediately; saving does not block browsing or loading another angle. Upload completion merges into the latest state, so out-of-order responses cannot replace other angles. Failed uploads retain their Blob for retry without rendering again; leaving the product cancels uploads and revokes temporary URLs. Persisted images remain private, owner-checked and revision-scoped, with the original immutable preview rules.

Cloudflare's `DurableDatabase` stores large design documents as content-addressed chunks. Summary queries guard SQLite JSON functions with `json_valid`, so they never parse a chunk pointer. A bounded cache retains only source-variant and design-presence metadata keyed by owner, draft, revision and exact storage content hash. The first chunked-document read validates the decoded reference; repeat summaries avoid reconstructing that document. This cache contains no vectors or images, and changed content invalidates it even at the same revision.

Focused verification: native SQLite and the actual Cloudflare adapter both return a summary under 1 KiB for an 18 MiB editable-document fixture; repeat chunked reads skip document reconstruction, while foreign owners and changed source variant mappings remain rejected. A controlled partial local gallery returned 1,463 bytes of metadata, showed five saved images with no renderer/document/context request, then started rendering only after **Load another view**. The earlier overlapping-upload and retry checks remain applicable. These local timings are not production latency guarantees. The running-shoe model's five views all contain printable layers and remain available on demand; the official SDK still rebuilds placement textures per view in version 0.1.11.

Checkout freezes the actual owned design and original image bytes. Large designs are staged locally by digest, then uploaded through the unified Gateway's `PUT /v1/orders/design-assets/{sha256}` before the order POST. Each order item contains either the inline design or `{asset_id, design_sha256}` in `design_snapshot_reference`. The upload uses the frozen order snapshot, never a later draft. Retries preserve the same order key, digest and private asset receipt. Original artwork manifests use that same digest. Sandbox/Live, funding and production approval gates are unchanged.

Focused checks: `node --test tests/design-request.test.mjs tests/design-documents.test.mjs tests/customization-gallery.test.mjs tests/cloudflare-database.test.mjs`; actual workerd/SQLite document persistence: `node scripts/smoke-design-save.workerd.mjs`. The cross-service checkout, exact original bytes, staff/factory hydration and isolation checks live in Fulfillment Center's `tests/platform-integration.test.ts`.

### Joint release verification

Released on 2026-10-10 in Fulfillment → Gateway → Storefront order:

- Storefront application commit `6ccaba3`, active 100% Worker version `0cc61104-368a-4c0a-8eb7-394fe759097c` at `https://demo.printine.dev`. Its bindings match the preceding version, including the existing SQLite Durable Object identity. The official clipart fetch uses Worker-supported manual redirect handling and rejects non-success responses.
- Gateway active 100% version `ec703968-ee27-4989-84a1-72a91ee1d94e`; its bindings are unchanged. Canonical health returns 200; unauthenticated key-info, Models and design upload remain protected with 401.
- Fulfillment Sandbox active 100% version `c1a6312c-8f57-48e7-b3da-8d96d31df666`; Live entry version `151c1398-76db-4908-a22a-33fef6d8782f`. Both databases applied `0019` and `0020` after backup, preserving every existing row/column fingerprint across 54 original tables. Existing service bindings, Access protection and production execution gates remain intact.

The actual previously failed 17,898,495-byte production draft was restored into its existing, empty owner-scoped revision. Its compressed restoration upload was 2,881,771 bytes and returned 200 with a 61-byte receipt. The official SDK then reopened that design and completed Next → Done → Bag: draft PUT 200 in 7.275 seconds, PNG preview POST 201, and the cart HTML response 9.371 seconds after clicking Done. Readback after the editor save retained all 15,709 vector paths and each path's geometry, transforms and colours. These are one observed production sample, not a general latency guarantee.

Production verification restored the existing shopper draft and added it to that browser's bag; it did not check out or create a Fulfillment asset/order. Large frozen-asset upload, order submission, original bytes, private staff/factory hydration and isolation were verified with the real Workers in an isolated local runtime. Production endpoint activation and authentication were checked separately.


For the near-term checkout scope and later service ownership, see [Full Custom order milestone](full-custom-order-milestone.md).

**Shop integration status, 2026-10-03:** Full Custom customers can choose a priced variant, open the same `@printine/pod-editor@0.1.6` package used by Designer Center, edit the published Model's printable areas, upload private images, save a local draft, and reopen it. This does **not** create a Gateway Design Session, submit a production render, put a POD item in the cart, or create a Printine order.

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
