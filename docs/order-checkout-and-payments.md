# Local checkout, background fulfillment and Printine payments

This is the current implementation contract for new checkout orders. Local checks
and release evidence are recorded at the end; a passing local test alone does not
establish a deployed version or Live payment support.

## Checkout completes using local storage

`POST /api/store/orders` performs no Printine HTTP requests. It validates the
customer/session, published local product and active priced SKU, shipping quote,
design owner, frozen work/Model/specification identity, App/environment and saved
preview. Easy snapshots also verify their canonical digest and permitted source
path shape. These checks read local SQLite and the saved App binding; they do not
call key-info, fetch an editor context or download approved artwork.

One SQLite transaction saves the order and fulfillment metadata, immutable preview,
private temporary design document and owned original-image copies, staged outbound
request and durable dispatch job. If local validation or copying fails, the whole
transaction rolls back. The transaction must commit before a successful response.
An accepted idempotent checkout replay returns the same local order, even if its
catalog source or editable draft has since changed.

The order's normal item JSON contains small identities and design status/reference
metadata. Complete Fabric JSON and original-image bytes live in separate private
temporary storage, outside Orders responses. Each copied customer image retains
its original source ID and owner; later draft edits or guest-image expiry cannot
change the accepted order's input. The checkout response may show that Printine
confirmation is pending; this does not undo the local order.

By default this demo does not collect a customer's checkout payment. Store retail
totals and the merchant's later Sandbox payment to Printine are separate amounts
and actions.

## Optional Stripe test payments

An owner or admin can turn on customer payments in **Admin → Settings → Stripe
payments**. Only Stripe sandbox keys are accepted: `sk_test_`/`rk_test_` secret keys
and a `whsec_` webhook signing secret. Live keys, live mode sessions and live mode
events are rejected. A new secret key is verified with Stripe before it is saved.
Both secrets are encrypted with `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` (a Worker
Secret in Cloudflare) and stored in `integration_settings`. Only the last four
characters are ever returned.

When Stripe is enabled, checkout runs the same validation and order transaction,
but saves the order with `payment_status = 'pending'`. Printine requests are staged
without a dispatch job, and the signed-in customer's bag is kept. The route then
creates a hosted Stripe Checkout Session in USD. Its line items come from the
frozen item metadata, falling back to one order line if rounding differs from the
saved subtotal. Shipping is a fixed amount. `metadata.order_id` links the session
to the order. Shoppers are redirected to Stripe. An idempotent checkout replay
reuses the order's open session. A replay of an expired order asks the shopper to
start again.

Payment is settled by `settleCheckoutSession`, which is idempotent and can be
reached two ways:

- `POST /api/stripe/webhook` verifies `Stripe-Signature` (HMAC-SHA256 with
  WebCrypto, 5 minute tolerance) and handles the `checkout.session.completed`,
  `async_payment_succeeded`, `async_payment_failed` and `expired` events.
- `POST /api/store/checkout/stripe/confirm` is called by `/checkout/complete`. It
  reads the session from Stripe by ID, so local development works without
  forwarding webhooks.

A paid session must match the order total and currency. Settlement then marks the
order `paid` and queues the staged Printine requests in the same transaction, and
clears the customer's bag. Only the order's current session can expire it. A late
completion still marks an expired order paid. `submitFulfillment` refuses orders
that are `pending` or `expired`, including manual admin submission.

Cancelling on Stripe returns to `/checkout?payment=cancelled`. That page calls
`POST /api/store/checkout/stripe/cancel`, which expires the open session, and the
bag is still there. Orders placed before Stripe was enabled, or while it is off,
keep `payment_status = 'not_required'`.

Local setup: create a Stripe sandbox, paste its test secret key, then run
`stripe listen --forward-to localhost:3020/api/stripe/webhook` and paste the
printed signing secret. In production, add the webhook endpoint shown on the
settings page (`<STORE_PUBLIC_ORIGIN>/api/stripe/webhook`) and subscribe to the
four events above. Pay with test card `4242 4242 4242 4242`.

## Easy snapshots and approved artwork

Saving an Easy cart design validates changes against its approved template's
actual `customConfig`, selected real Model variant and owned uploads. It freezes
real `print_areas` millimetre dimensions and mask identities with the edited
document. New snapshots include `_easy_assets`, a server-created allowlist of only
the approved artwork/image renditions used by the design. Their source path,
asset ID, role and MIME are covered by the same canonical snapshot digest.

Checkout freezes that snapshot without a fresh upstream read. Background work
resolves only the saved work and revision through
`/v1/design-products/{workId}/customization-assets/...?revision={workRevision}` using the
original App/environment. It does not consult a later product, draft or customer
image-library row, follow an arbitrary URL, or substitute the latest revision.
Older snapshots without the allowlist read their fixed-revision context in the
background to verify Model/specification and approved image membership first.

Each resource request remains subject to Printine's current authorization and
withdrawal checks. A withdrawn or inaccessible revision fails preparation for
merchant attention while the local order and its frozen inputs remain available.
Approved working images are not private designer originals or a claim of
production-ready resolution. Source bytes are not resized or recompressed.
Downloads run with at most three concurrent reads; original-artwork limits remain
10 MiB per file, 30 sources and 20,000,000 bytes per item. Deterministic source IDs
and ordered provenance make retries produce the same final design digest.

## Background archive and order acceptance

Next `after` starts dispatch after the HTTP response, and a persisted Durable
Object alarm recovers queued work. Jobs have atomic claims, a 120-second lease and
at most two active workers per storefront. Temporary failures retry up to eight
attempts, with backoff capped at five minutes. Non-retriable client errors pause
for merchant attention. Admin retry and a validated checkout replay resume the
same saved request; a new order or idempotency key is unnecessary.

The worker prepares one frozen design at a time, resolves its approved images and
builds a manifest from the exact private originals. Through the configured Gateway
and original `orders:write` App it then:

1. Archives the immutable design with
   `PUT /v1/orders/design-assets/{designSha256}`.
2. Registers the validated face/original manifest with
   `POST /v1/orders/design-assets/{designSha256}/artwork-manifest`.
3. Archives each original with
   `PUT /v1/orders/design-assets/{designSha256}/artworks/{sha256}`.
4. Persists the completed compact `design_snapshot_reference`, including
   `artwork_archive_required: true`, and submits the frozen order with
   `funding_mode: "manual"` and its stable order idempotency key.

Printine validates the archived document, owner, manifest, hash, MIME and original
sizes. The manifest route reads the already archived private design; it never
fetches a URL supplied by the caller. The order-create transaction adopts complete
archived assets. These upload paths provide no public download API.

Each completed reference is saved before moving to another design, so a retry
reuses successful work. A timeout or remote rejection retains the local private
inputs, job and error. After Printine has accepted the order and the required
archive is confirmed, the shop removes those temporary private order-design and
image copies. It keeps order metadata, preview, receipt, compact Printine reference
and job history. Cleanup does not turn the shop Orders API into a design library.

## Explicit Sandbox payment

New Printine submissions use manual funding. Printine acceptance does not reserve
or capture funds. Once Printine approves a fulfillment quote, Admin → Orders →
Unfulfilled and the fulfillment detail show **Awaiting Printine payment**. An owner
or admin reviews the quote, its currency and total, then explicitly confirms a
single payment or the selected batch. Buyer pages do not expose account balances
or merchant funding amounts.

Quote review uses `GET /v1/orders/{id}/payment-quote` with `orders:read`. Confirmation
uses `POST /v1/orders/{id}/payments` with `orders:write` and a fresh owning
App/workspace/environment authorization check. The frozen body is:

```json
{
  "request_key": "a-stable-payment-request-key",
  "quote_id": "the-reviewed-quote-id",
  "expected_version": 3,
  "expected_order_version": 7,
  "currency": "USD",
  "amount_minor": 1250
}
```

`Idempotency-Key` must equal `request_key`. The server validates both reviewed
versions, currency and amount; it does not silently accept a new quote. Successful
payment captures the Sandbox account's test balance and returns a verifiable
simulation receipt. This does not collect buyer funds, charge a Live account or
perform a production fulfillment action.

HTTP 402 means insufficient available Sandbox funds. HTTP 409 means the quote,
order version, hold or funding state needs review; load and approve a fresh quote
before a new payment. An uncertain network/5xx result retains the exact payment
intent, key and payload. Retry that same intent to reconcile; never generate a
replacement key just because the response was lost. A repeated successful key
returns its original payment receipt without a second debit.

Batch payment processes individual upstream payments with individual saved
intents and results. It can partially succeed; failed or uncertain items remain
visible and must not make already successful payments run again. There is no
upstream all-or-nothing bulk-charge endpoint. Only explicit confirmation calls the
payment endpoint; checkout jobs, alarms, synchronization and webhooks cannot pay.

## Compatibility and data access

Existing automatic-funding orders keep their original mode and behavior; this
change does not rewrite or backcharge historical orders. Omitted upstream
`funding_mode` retains its historical default and canonical request hash. Old
inline/asset references remain supported by their existing recovery paths, without
automatically resubmitting them or migrating their original designs.

Orders reads return purchase metadata, previews, status and minimal design/asset
references. They never return complete design JSON, original bytes, private
storage keys or original-download links. Design retrieval for authorized production
staff remains a Printine capability with its existing permissions; the shop does
not provide an alternate path around it. Local temporary attachments are private
job inputs and are removed only after verified upstream acceptance and archival.

## Validation and release evidence

Focused local checks:

```sh
node --test tests/easy-order-local.test.mjs tests/easy-cart.test.mjs tests/easy-customization-context.test.mjs
node --test tests/easy-orders.test.mjs tests/design-documents.test.mjs tests/printine-payments.test.mjs
pnpm typecheck
pnpm build
```

The Easy local/context/cart checks pass 57 tests with actual SQLite and synthetic
upstream responses, including fully offline preparation, identity/owner rejection,
fixed-revision legacy resolution, byte limits, withdrawal failures and deterministic
retries. The 11 Easy order integration checks also pass, establishing atomic
order/private-input/job persistence, a real checkout route's offline 201 response,
response isolation, source deletion independence, background retry, stable upstream
create idempotency and successful cleanup. Synthetic tests do not call a real
payment endpoint.

Final local verification: all 430 Storefront tests pass, `pnpm typecheck` and
`pnpm build:cloudflare` pass, and lint passes for the changed source/test files.
Repository-wide lint still reports 12 existing `react-hooks/refs` errors in the
unchanged `components/admin/PrintineOrderChanges.tsx` and an existing anonymous
default-export warning in `cloudflare/worker.mjs`.

The 80-order metadata regression uses nine SQL statements for the list and two
for the sidebar summary, without loading design documents. A local synthetic
23.5 MB document previously made a single-order read take roughly 401–432 ms;
these are isolated regression measurements, not production browser timings.

### Activated release, 2026-10-19

All implementation commits below were pushed and their remote branch tips
verified. Storefront runs the implementation from `afee02c` on `main`. Gateway
uses `2bb81c4` on `codex/manual-order-payment`. Fulfillment uses `aeba1d9` plus
`0e2297c` on `codex/manual-order-payments-release`; the second commit preserves the
freight bulk-status fix that another task released while this work was underway.
Its two files exactly match the previously deployed `c821bc8` / main `0341dd9`.
The isolated release starts at deployed `0758719`, excludes unreleased Customs
and shipping changes, and does not deploy the unrelated main checkout.
Developer OpenAPI and integration documentation were pushed as `5ce2e14` on
`codex/manual-order-payment-docs`; the Developer applications were not redeployed.

| Worker | Active version, 100% traffic |
| --- | --- |
| `printine-storefront-demo` | `c9689d38-11e3-43e0-a6d8-b2745fe72698` |
| `printine-api-gateway` | `a48c1c3a-bde1-452a-8f55-6cfa1dc749e7` |
| `printine-fulfillment-sandbox` | `cc0a00be-76bb-4f93-b3a9-f353aeb76f1d` |
| `printine-fulfillment-center` | `22abbefd-729f-46fb-991c-a49f604513af` |

Standard Wrangler migrations applied only `0033_manual_order_payments.sql` and
`0034_design_asset_artworks.sql` to both existing production D1 databases.
Read-only ledger checks confirm `0031` / `0032` were not applied. Storefront's
existing `demo-v1` Durable Object upgrades its local schema and builds historical
metadata once; the authenticated production Orders view successfully displays
all 13 existing orders. No local database or fixtures were uploaded.

Fulfillment check, 1,690 tests and release build passed before the concurrent
freight fix was preserved; the resulting final code also passed check, 162
targeted logistics/payment/archive tests and release build. Gateway check/build
and 212 tests passed (three opt-in tests skipped). Developer check, both builds
and 164 tests passed (three opt-in tests skipped).

Canonical live curl checks return 200 for `/`, `/shop` and the reported Easy
Customize product. Anonymous admin summary returns 401/no-store; the admin
payment POST without same-origin/session proof returns 403/no-store. Gateway
quote and payment routes return 401/private no-store without authentication.
Authenticated browser verification displays both payment columns and opens the
read-only quote dialog; an existing automatic order is correctly rejected for
manual repayment, with no confirm-payment control. The Unfulfilled tab currently
has zero historical orders. A Products-to-Orders navigation displayed all 13
orders in about 677 ms in this browser, compared with two pre-release attempts
exceeding the 3-second wait window. This is a single browser observation, not a
latency percentile or first-load guarantee.

No real checkout, balance debit, payment or fulfillment execution was used for
production verification. New manual-order payment, response-loss reconciliation
and partial batch results were exercised with local controlled transports.
DSFulfill execution remains disabled. Screenshot evidence is retained at
`/tmp/printine-orders-release-qa/live-unfulfilled.png` on the release machine.


## Native App return flow (2026-10-30)

Native checkout can send `paymentReturn: { version: 1, state: <random UUID> }`.
The destination is fixed by the server; arbitrary return URLs are rejected.
Stripe session metadata retains this state. The orders response includes
`checkoutSessionId` and, for App sessions, `checkoutReturnState`. Idempotent
replays keep the original open session and original return state.

App sessions return to `/api/store/checkout/app-return`, carrying only order
number, state and (on success) session ID. This route never confirms payment or
changes a cart. Android App Links intercept the HTTPS path; iOS uses its system
browser session's fixed `com.printine.index` callback scheme. A minimal handoff
page provides a fixed Open Printine fallback if the browser cannot open the app.
No account Bearer or guest access token is in the return URL.

The App matches the return to its encrypted pending checkout, then calls the
existing confirm endpoint with `sessionId/orderNo/accessToken` (or native Bearer).
For this owned form, confirm checks the order owner and Stripe order identity
before settlement. Existing Web calls without orderNo remain compatible.
Webhook settlement, amount verification and fulfillment idempotency are unchanged.
The Web success page clears a guest bag only for its matching browser checkout,
so an old native return cannot erase another browser checkout or guest cart.

Deploy the Web changes before testing a new App payment. Existing Stripe sessions
retain their prior success/cancel destinations. The association response at
`/.well-known/assetlinks.json` currently uses this workspace's Android test signing
certificate; replace/add the production/Play signing fingerprint when those keys
are introduced. This association is not iOS signing or an Apple account change.

Regression evidence: 19 local payment/return UI tests and a Next production build
pass with mocked Stripe and in-memory databases. No live order/payment or
production deployment was performed for this integration.

## Phase 2B designed products · local candidate

Catalog imports use the approved revision's frozen variants. The merchant sets retail prices and store SKUs. Matching variant IDs preserve configured prices on refresh. A changed or withdrawn listing is reconciled via the signed Printine webhook endpoint and the current catalog detail. Unavailable products return to draft and the operator can republish after reviewing them.

Ready to Buy uses the approved fixed design and preview. Easy Customize validates the buyer edit against the approved rules and retains the buyer's final preview. Both request an order-line-specific production preparation before saving the shop order or creating a consumer payment session. Retry the same checkout identity and the same line. Once accepted, the queued submission to `/v1/orders` uses the prepared ID. Older orders still use their existing frozen paths.

Storefront checkout remains scoped to its configured Sandbox App for Printine fulfillment. Shopper payment and the merchant's separate Printine quote confirmation are independent.
