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

This demo does not collect a customer's checkout payment. Store retail totals and
the merchant's later Sandbox payment to Printine are separate amounts and actions.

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

Release evidence will record scoped commits, remote schema application, active
Worker versions and canonical live smoke results after activation. No real
checkout or payment is used for production verification.
