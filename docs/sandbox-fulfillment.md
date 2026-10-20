# Sandbox Printine fulfillment

The current checkout and manual-payment contract is in
[Local checkout, background fulfillment and Printine payments](order-checkout-and-payments.md).
The dated milestones below retain historical compatibility and verification notes.

## Confirmed order design transfer

Editable drafts remain owned and stored by the shop. Only an accepted checkout's
frozen design is transferred to Printine; this does not synchronize all drafts.
Checkout performs local SQLite checks only, then saves order metadata, previews,
private temporary frozen documents/originals, outbound metadata and durable jobs
in one transaction. It calls no Printine context, resource, key-info or archive API.
Initial staging and order display read bounded metadata without assembling every
line's vector object graph.

The background worker selects one frozen design at a time, resolves Easy approved
images against the saved work/revision, archives its document, manifest and
originals, then submits a compact reference in a `funding_mode: "manual"` order.
Each completed reference is saved before preparing another line; retries preserve
successful uploads and the order idempotency key. Any failure retains private
inputs and the saved shop order for retry. Verified Printine acceptance plus
completed archival permits cleanup of these temporary private copies. Order reads
expose metadata, preview and status only, with no complete design or original-file
download. This transfer does not request a Render job or generate factory files.

`node scripts/smoke-order-documents.workerd.mjs` exercises the real SQLite Durable
Object adapter and actual initial fulfillment staging with two synthetic 23.5 MB
designs, verifies every design value at the mock upload receiver, and checks that
retry sends no completed document again.
The receiver is local; this test does not establish production Gateway latency or
prove the original failed order's exact allocation. The matching Fulfillment
release verifies archive ownership, compressed file length and wire digest during
order ingress, without decompressing and parsing the complete design again.
Upload and later source reads retain full document verification.

Historical orders missing a frozen artwork manifest retain their existing private
recovery path and require their original files. New checkout freezes private
inputs locally and builds the final manifest in the background. A small item
metadata/reference projection keeps full documents out of normal Orders reads.

## Large design document handoff — 2026-10-10

Large frozen designs use `PUT /v1/orders/design-assets/{canonical_sha256}` through the configured unified Gateway, authorized by the original connected App's `orders:write`. Fulfillment stores an immutable private asset scoped to App, Workspace, environment and bound customer. A compact `design_snapshot_reference` replaces the large inline document in the order request. Existing small inline orders, request size limits and order idempotency keys remain compatible. Original artwork manifests, staff source downloads and factory render inputs resolve the exact frozen document and verify the same canonical digest. Upload receipts retain the first file's actual byte length/file hash; equivalent JSON key ordering still yields the same canonical design digest. No public design-document download is introduced. Requires Fulfillment migration `0019_design_assets.sql` and matching Gateway/Worker release. The 10 MiB original-image limit also requires `0020_original_artworks_10m.sql` on both Fulfillment databases; back up and compare existing records before and after its constraint upgrade. The per-item 20,000,000-byte original budget and 30-file limit remain unchanged. See [editor integration](pod-editor-handoff.md).

## Sandbox funding gate — 2026-10-06

New Storefront submissions use manual funding: Printine acceptance and an approved quote do not reserve or capture funds. Unfulfilled and order detail show Awaiting Printine payment when payable. An owner/admin reviews the quote and explicitly confirms one payment or a batch; successful confirmation debits the Sandbox test balance. Checkout, alarms, sync and webhooks cannot pay. Existing automatic-funding orders keep their previous reservation/capture behavior and are not changed to manual. Do not create a duplicate shop order when funds are missing. The account view separates total, reserved and available amounts; absent available data is unknown, not the total or zero. Subscribe explicitly to `order.funding.updated`, or use Sync fulfillment to reconcile. Existing subscriptions are not modified and signed events remain App/environment scoped and version ordered.

Simulation quote/refund controls belong to Fulfillment staff, not Storefront or public Gateway writes. Approved cancellation/address changes can release reservations before production, or require financial review after capture; cancellation is not an automatic refund. Buyer order hydration does not expose account balances or funding amounts. Old Printine receipts remain legacy and are never backcharged. No Storefront database migration, actual buyer payment, account recharge provider, Live charge or DSFulfill call is introduced. See [Fulfillment funding runbook](../../printine-fulfillment-center/docs/SANDBOX_FUNDING.md).

## Split Printine parcels

Fulfillment Center can register multiple Sandbox parcels against one accepted child order, allocating quantities from the same frozen purchase lines. A single purchased line can ship in batches through different carriers. Order reads and signed events add `shipments` and `shipping_summary`; partial shipment keeps remote status `fulfillment`, and the shop derives “Partially shipped” from the quantity summary. Multiple carriers do not create a second sale, payment, child submission or idempotency key.

Admin and buyer order pages show each active parcel's carrier and tracking; buyer details link quantities to the original purchase lines. Void records remain in the admin receipt but are excluded from buyer active tracking and shipped totals. Package exceptions still show an attention state. All parcels must be delivered before the child is delivered; stale events cannot replace its latest parcel list. Sync queries recover missed notifications. Subscribe the development Webhook to `order.fulfillment.updated` and `order.tracking.updated` in addition to shipped/delivered/exception; existing subscriptions are not changed automatically.

Apply Fulfillment migration 0007 locally. No Storefront database upgrade is needed: the existing versioned receipt JSON retains the additive fields. Gateway forwards the authorized business receipt and Developer Platform signs its raw JSON without changing event types. See the [split shipment runbook](../../printine-fulfillment-center/docs/SPLIT_SHIPMENTS.md) for staff operations and limits. This is not DSFulfill integration or a production release.

## Webhook receipt diagnostics

Settings now separates App/account configuration, shipping, webhook setup and delivery logs. `/admin/settings/webhooks` shows signing-secret status and the latest verified test; `/admin/settings/webhooks/logs` stores successful and rejected receiver deliveries, including signed Developer Center tests. See [receipt logs and troubleshooting](webhooks.md). The receiver logs are independent of the balance service and retain metadata for 30 days (maximum 5,000 records); fulfillment deduplication records remain intact.

## Original Sandbox milestone

Implemented locally on 2026-10-04, not deployed. An owner/admin can read the connected App's bound Sandbox balance and authorized transactions under Admin → Settings → Printine fulfillment account. Developer Center still only shows binding metadata. Storefront sends the encrypted Developer App key through Gateway; buyers do not receive keys or account finances.

After staff create an account and the App owner manually binds fbind_ in Developer Center, connect the App's development key in Storefront Settings. API base and credential encryption settings reuse the existing connection. Financial queries are owner/admin-only. Order operations require an authenticated active store admin and same-origin JSON mutations.

Sandbox checkout stages local outbound metadata and a durable job in the same SQLite transaction as the shop order, preview and private temporary frozen design/original copies. Full Custom and Easy Customize POD lines require matching local App/environment, a saved real Model variant mapping and preview; manual lines stay local. Checkout makes no Printine requests. Background preparation archives the private 32 MiB design document (up to 8 MiB compressed), manifest and originals, then submits a compact reference. The existing 10-POD-line, 550000-byte-per-preview and 3000000-character request limits remain; inline design support is retained for historical payloads. Stable keys and saved references are reused on retry. A network or remote rejection leaves the local order saved, with its private inputs retained and an actionable admin error. Printine acceptance, explicit Sandbox payment, production status and checkout success remain separate states.

The App ID and environment are frozen with the order. Replacing the connected App key does not transfer old designs or requests to the new App. The order page shows both App identities and suppresses retry when they differ. Reconnect the original App on the configured Gateway to retry its frozen request, or make a new test order from products imported under the current local App. Replacing the connected App deliberately unpublishes the previously imported products; they must be reviewed before publication under a restored connection.

After a POD request is staged, the shipping address is frozen on the shop order. Editing the local address alone would not change the request already sent to Printine, so the admin address editor is disabled for that order until an explicit remote address-change workflow exists. Manual-only orders retain address editing.

Storefront stores remote order ID, receipt, version, submission error and received event hashes. In Developer Center, create a development endpoint at /api/printine/webhook for order events, then save its one-time signing secret in Storefront Settings. The secret is encrypted with the existing credential key. The receiver checks timestamp/HMAC, App/environment and known submitted order; rejects forged signatures or conflicting event IDs; ignores stale versions; and queues notifications arriving before the POST receipt. Sync Printine status reconciles missed notifications. Tracking appears in the POD section and buyer order timeline.

Schema tables printine_order_requests, printine_webhook_settings and printine_received_events initialize additively; existing orders are retained. Back up SQLite and its encryption key together. Old data, original assets and manual fulfillment history are not rewritten.

The sibling Fulfillment Center [runbook](../../printine-fulfillment-center/docs/SANDBOX_INTEGRATION.md) covers isolated startup and full steps; its [API contract](../../printine-fulfillment-center/docs/FULFILLMENT_API.md) defines scopes, fields, preview limits and signature format. The cross-project tests use explicit synthetic Sandbox assets and a real signed HTTP receiver, not production renders. The isolated launcher does not connect Model/Designer/Render services; existing Full Custom product creation still needs those services.

Ordinary local connection verified on 2026-10-05: Storefront 3020 calls the unified Gateway 18794, and Gateway uses the private loopback `ORDER_ORIGIN=http://127.0.0.1:18793` override for the local Fulfillment Vite Worker. Internal tokens remain in the respective private Worker configuration files; Storefront keeps only its App key. This ordinary local state has Fulfillment migration 0002 and a separately created development account bound through the staff API and Developer Center. Existing live fixture customers and balances were preserved.

The actual Full Custom child order `PMUUPKDZA1389-P1` was accepted as `created`, version 1. A repeated POST with its original idempotency key and frozen payload returned the same Printine order, with exactly one persisted order for that external ID. The private fulfillment preview returned 200 and matched the frozen Storefront image byte-for-byte. The admin card displays the receipt and Sync Printine status works. This verifies local order acceptance and query reconciliation; automatic webhook delivery in this ordinary environment still needs its separate event and endpoint configuration.

No online payment, automatic recharge/debit, live orders, trusted production-file assertion, official printine.com client or DSFulfill call is implemented by this milestone. Domain/DNS configuration is unchanged.

## Factory artwork handoff (2026-10-05)

Full Custom saves now pin printable area IDs, names and millimetre dimensions with the design. Checkout copies every image used in each face (including nested groups and backgrounds) from the design owner's private image library into immutable order snapshots, alongside the preview. Source bytes are not resized or recompressed; SHA-256 links repeated originals to each face. Guest image-library expiry and later design edits no longer remove a new order's source files. Limits are 10 MiB per original, 30 originals / faces and 20 MB of originals per item.

For new orders, background preparation registers the frozen design/face/original archive through Gateway using the original App's orders:write scope before child-order submission. The manifest is bound to the final canonical design digest and the order request uses its completed private asset reference. Failed archival leaves the local order and private inputs available for retry. Existing accepted orders retain their prior post-acceptance archive/recovery path; retry uses the same child order, item IDs and hashes, without creating a replacement order or key.

Admin → Orders → Printine fulfillment → **Sync fulfillment** also retries archival. Historical orders recover only from their frozen order design and the original draft owner, not the current draft. Recovery requires those original files still to exist; missing owners/files give an explicit error. Older designs without pinned physical dimensions keep them unknown rather than fetching a potentially changed model. No automatic historical-data rewrite or upstream submit is performed by a migration.

The **Sync fulfillment** button updates status, artworks and prices. After archival it also sends each item's frozen shop USD unit price and, if available, the public Model variant salePrice / saleCurrency through commercial-snapshot. The catalog quote must match the order's Model/version/variant; missing scope, unavailable price or version drift remains unknown and never becomes zero. It is a reference quote observed at synchronization, not the amount historically charged. It is not Mockup's internal costPrice. Known non-null values are retained; later sync may fill an unknown quote but cannot replace the saved retail price or reference price. No currency conversion, margin computation, charge, ledger write or event is performed. Fulfillment migration 0004 is required; no new Storefront schema upgrade is needed for this price follow-up.

The admin fulfillment card separates its status, item list, shipping progress and actions. **Details** expands the remote order ID, version and original artwork archive information. **Order changes** has its own request actions and **Refresh requests** control; refreshing reconciles the existing requests without submitting a new change.

Fulfillment staff can download each face's originals or a factory ZIP containing local originals, frozen layouts, the order/SKU/quantity/model-version manifest and the effect reference. This package is source material, not approved print-ready output. Fonts, DPI, bleed, masks/cut lines, colour and final per-face print files still need production generation/review. Buyers and developer API reads do not expose source downloads.

SQLite schema version 29 adds order artwork manifest / file tables and an archive-completion timestamp. Fulfillment adds migration 0003; apply it locally before artwork synchronization. Existing financial rows, shipping status and manual fulfillment history are preserved. Cross-project synthetic tests verify original retention after guest-library deletion, repeated uploads, face mapping, ZIP export, hash corruption/missing-file failures and developer-download denial.

## Merchant cancellation and address-change requests

Admin order Timeline records accepted submissions, proposal confirmations, withdrawals and observed Printine review/application results. Changes are deduplicated by fulfillment request, change ID and request revision, so refreshes and idempotent retries do not add duplicate activity. Local actions retain the original staff name; fulfillment results keep the provider attribution. Existing accepted intents and verified webhook history are reconciled on load, while private queries supply the original submission/current decision timestamps and decision reasons. Missing intermediate historical revisions are not invented. These merchant-only records and requested address details are never added to buyer order responses.

**Refresh requests** updates both the request cards and Timeline. A rejected request shows **Rejection reason** even when its details are collapsed, and the same reason is visible in Timeline. If Printine has not supplied a reason, the UI says so. Minimal signed webhooks can record the decision immediately; its private reason is filled in by the next request refresh. The **View activity in Timeline** link jumps to the order history. This adds a local history table and a nullable staff-name field to saved intents; schema initialization also works for already-running development database connections.

2026-10-05 adds **Order changes** to accepted Printine fulfillment groups in Admin order detail. The server resolves the original remote order from the local order/group, verifies the currently connected owning Sandbox App and uses the existing encrypted server-side key. The admin proxy supports private capabilities/query plus submit/confirm/withdraw, never fulfillment review/apply. Buyers see minimal pending/result state and effective cancellation counts only; their original purchase totals and address book are not rewritten.

SQLite schema 34 adds `printine_change_intents`. Endpoint, complete payload, hash and request key are saved before sending; unknown connection/5xx results remain queryable and retriable across refresh with the same key. Explicit 4xx refusals retain their error record and close that local pending intent. The UI freezes submitted payloads, supports saved-intent retries and uses a native accessible dialog. Query checks matching capability/list/receipt versions before exposing a new action. Cancellation acceptance is not application or refund; proposal confirmation is not final execution. Unknown fees cannot be confirmed.

Address-change forms retain separate first and last names, prefilled from the frozen checkout address or a locally recorded applied change. Both fields stay in the local intent for refresh/retry; the server combines them into the existing Gateway `recipient.name` field and removes the local name fields before forwarding. Pending or rejected requests do not replace the effective recipient. Legacy full-name requests remain compatible; an unfamiliar full name is shown for reference and requires explicit first/last entry rather than guessing the split.

The Country / region dropdown reads the same delivery destinations as checkout, displays country names and submits two-letter codes. The current effective country remains selectable if it has since been removed from the shop's delivery configuration.

The receiver accepts cancelled status, applies minimal `change_summary` and cancelled item quantities with existing signature/event-ID/order-version rules, and retains parcel tracking. Full approved cancellation is shown as Cancelled; partial progress uses effective quantities. Register `order.change.updated` and `order.cancelled` explicitly on the App webhook endpoint; existing subscriptions are not modified. No new signing secret is required.

Restart Storefront for schema initialization; do not reseed, resend old orders, mutate frozen original purchase/designs, or place a new order just to enable changes. [Detailed contract and staff operations](../../printine-fulfillment-center/docs/ORDER_CHANGES.md). Supplemental orders, buyer self-service requests, real refunds and factory actions remain deferred.


### Checkout latency and durable dispatch

Schema version 41 introduced `checkout_fulfillment_jobs`; the current private-attachment implementation is described in the checkout guide. Checkout freezes the local order, previews, original owners/bytes, private design documents and outbound metadata/job together, then returns 201 using local SQLite only. Approved resource resolution, Printine authorization, artifact uploads, order acceptance and commercial-snapshot synchronization continue through Next `after` and a persisted Durable Object alarm. Only new confirmed checkouts enqueue jobs; historical orders are not automatically resubmitted. The confirmation page indicates pending Printine confirmation. Failed preparation retains its private inputs; only verified acceptance and required archival permits their cleanup.

All checkout dispatchers share a maximum of two active fulfillment jobs per storefront. Each job has an atomic claim and a 120-second lease. Interrupted jobs recover after lease expiry using the same frozen payload and idempotency key. Temporary failures retry up to eight attempts with backoff capped at five minutes. Client errors other than 429 pause for merchant attention; Admin retains its existing explicit retry. A validated replay can resume its own pending/failed job. The internal alarm route cannot be authorized with an HTTP header. Daily storage GC remains daily even when job alarms run more often.

`POST /api/store/orders` exposes `Server-Timing` for local design preparation, local save and total response work. Logs contain phase durations only. Approved Easy image reads run in the background with a concurrency cap of three and deduplicate within a design. Their fixed work/revision URLs remain subject to Printine authorization and withdrawal checks. Background failure never converts a committed local order into a failed checkout response.

Adding an Easy item validates the design on snapshot save. It may reuse the editor's recently validated template for up to two minutes, scoped to database, exact connected credential, Gateway, App/environment, product, work revision and Model, with an 8 MiB memory budget. Public context reads fetch fresh upstream context. Cached data is copied before validation, and local publication/SKU/connection checks still run on every save. The saved canonical digest covers actual physical print areas and the approved image allowlist. Preview upload checks owner, local publication, App/environment, work revision and SKU provenance without reloading the template. Unchanged previews reuse decoded gallery pixels when possible. Checkout validates the frozen snapshot locally; only background work resolves fixed-revision approved resources, with a fixed-revision context read for old snapshots missing an allowlist. Original artwork is never resized by the display-preview optimization.
