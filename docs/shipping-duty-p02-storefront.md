# Storefront fulfillment payment contract adaptation — P0.2

Implementation date: 2026-12-04. Baseline: `0830d08`; branch: `codex/shipping-duty-storefront-20261204`. PR #1 includes the FC CNY contract correction requested during parent review.

## Approved contract and real request path

`lib/server/printine.ts` defaults to `https://api.printine.dev` and uses the saved Developer Key. Existing `/v1/orders/{id}/payment-quote` and `/payments` traverse Gateway to FC. Their approved types are **FcPaymentQuoteResponse / PublicQuote in CNY** and **FcPaymentRequest**. The Storefront does not call MC settlement endpoints or consume MC USD quotes. The earlier USD implementation was corrected to match this actual chain.

The approved source remains FC `shipping-duty-phase0-p0.2-2026-12-03` and Phase 1 `COORDINATION.md`. Shared generated types are the reference; local payable types narrow nullable/incomplete public previews only after runtime validation. This repository performs no FC pricing or MC FX calculation.

## Decisions and safety bindings

- Select v2 only from trusted upstream `pricing_contract_version:2` and `contract:printine.fulfillment-quote.v2`. Malformed/partly marked v2, MC USD, preview, incomplete and transport-only projections cannot fall back to legacy. FC owns its default-off `FULFILLMENT_QUOTE_V2_ENABLED` gate; this change sets no enabling value or browser-controlled pricing switch.
- The FC envelope uses `order_id`, `current_order_version`, `funding_version`, `quote`, `can_pay`, `reason`. Payable reads require `can_pay=true`, `reason=null`, safe versions and matching persisted remote order, quote order and current order version. The business quote sequence is independent of pricing contract revision 2.
- Accept only a frozen published CNY fulfillment quote with full customs-duty/handling coverage and VAT/IOSS exclusions, immutable snapshot/plan hashes, non-null identity, and complete parcel plan/products/customs/transport/duty/handling/liability/compliance/merchant-payable/overall statuses. Blocking issues reject payment. `calculation=not_calculated` is allowed for reviewed included unknown fees.
- Enforce `expires_at = min(published_at + configured ttl_seconds, known_rule_deadline)` exactly. Validate UTC calendar dates, publication after preview, configured TTL bounds, five-minute preview-token policy, and expiry after publication. New confirmations also require current time within publication/expiry. No midnight or independently invented expiry limit is imposed.
- Validate CNY products from product lines, shipping from public parcel selling prices, prepaid duty/handling from each parcel's two distinct fees, and the full payable total/known subtotal. Reject unsafe integers, duplicate identities/fee types, null payable amounts, missing coverage/compliance or unknown responsibility. No carrier cost, raw FOB, private evidence or second pricing engine is introduced.
- A reviewed included fee may retain `estimated_cny_minor=null`, `calculation_status=not_calculated`, `prepaid_cny_minor=0` with complete liability/compliance/payable state. UI says “Included · amount not calculated”, separate from the zero amount prepaid. Exact Printine prepayment still requires a computed amount; recipient unknown amounts cannot pass.
- Freeze the entire FC quote in `quote_json` and exact FcPaymentRequest in `payload_json`. Body binds quote ID/version, order version, snapshot hash, CNY amount/currency, contract revision and acceptance. There is **no fc_quote_id**, source_totals, conversion or USD settlement field in this FC payload. Same identity with altered snapshot content is rejected; a new quote creates a separately confirmed intent.
- Require local `acceptedQuote=true` for new v2 confirmation, re-read upstream eligibility, and compare the entire frozen quote before dispatch. Changed/expired quotes need a new review and explicit confirmation. Review and reload never pay automatically.
- Recover pending/unknown intent before new-operation freshness checks. Replay exact original body/key after expiry or upstream closure. Locally succeeded results remain cached without recalculation. Preserve legacy snapshot reading and original inflight bodies. Recheck inflight state in the intent-creation transaction to avoid replacing a payment started during the quote read.
- Keep Sandbox/development connection, App/workspace/environment/order identity, roles, mutation-origin guards and TOTP authorization. Grants bind the full immutable body. Both payment dispatch and grant binding reject a quote belonging to another remote order. Existing receipt order/request-key/quote/version/currency/amount/simulation checks remain; contradictory optional FC contract/hash/order metadata produces an uncertain result. No new receipt DTO is invented.

## API and export inventory

Existing upstream paths:

- `GET /v1/orders/{order_id}/payment-quote`: FcPaymentQuoteResponse with CNY PublicQuote; legacy shape while the upstream feature remains off.
- `POST /v1/orders/{order_id}/payments`: FcPaymentRequest fields `contract`, `pricing_contract_version`, `request_key`, `quote_id`, `quote_version`, `order_version`, `quote_snapshot_hash`, `amount_minor`, `currency:CNY`, `accepted_quote:true`. No `fc_quote_id`. Idempotency header equals the frozen request key. Legacy inflight requests remain unchanged.

Existing local `POST /api/admin/orders/printine-payments`:

- Review: `{action:"review",orderIds,fulfillmentOrderId?}`.
- Authorize: `{action:"authorize",intentIds,code}`.
- V2 pay: `{action:"pay",intentId,acceptedQuote:true,authorizationToken?}`. Client amount/currency/hash/order/pricing overrides are rejected. Legacy requests keep their previous shape.

Exports:

- `lib/printine-payments.ts`: `FULFILLMENT_QUOTE_CONTRACT`, `LegacyPaymentQuote`, `UnifiedPaymentQuote` (payable frozen FC CNY projection), `FulfillmentFee`, `PaymentQuote`, `PaymentReview`, `PaymentResult`, `isUnifiedPaymentQuote`, `paymentQuoteAmount`, existing `fulfillmentMoney`.
- `lib/server/fulfillment-payment-quote.ts`: `validPaymentQuote`, `quoteTime`, `canonicalPaymentQuote`, `paymentBodyForQuote`, `frozenPaymentMatches`. Consumer validation/identity helpers only.
- `lib/server/printine-payments.ts`: existing `requirePaymentAdmin`, `reviewPrintinePayments`, `payPrintineIntent` with `acceptedQuote` in its authorization context.
- No new HTTP route, DB table/column, migration or dependency. Retail checkout shipping/editor/catalog/OAuth/Live behavior is unchanged.

## Public fixture provenance and tests

`tests/fixtures/fulfillment-quote-fc-p02.json` vendors only `id`, `preview` and `fc` from DC's committed public examples, preserving quote values, hashes and timestamps. Source: DC commit `66013f6d3b9d76d5a353845c63167fb23d2f5797`, `apps/developer/public/fulfillment-quote.examples.json`, artifact SHA-256 `594a2a75d2b797a868f99a9fe5599102fd7bff82f49dbdecec60292a277b7123`. Fixture JSON records approved source schema/examples hashes. It contains synthetic public data only; no MC-generated example substitutes for an FC response.

The unchanged ten FC responses run through the actual Storefront review/confirmation service with only the local request's remote order identity and clock configured to the fixture. Cases cover prepaid, reviewed included unknown tax, recipient liability, multiple parcels and incomplete null quotes. Further mutations test TTL/dependency cap, preview/transport/MC rejection, completeness/compliance/coverage, exact integer totals, snapshot/order/hash bindings, explicit HTTP acceptance, TOTP, unknown replay and immutable paid history.

Validation command (concurrency 2):

```sh
node --test --test-concurrency=2 tests/printine-payments.test.mjs tests/payment-security.test.mjs tests/printine-payment-ui.test.mjs tests/printine-connection.test.mjs tests/printine-wallet.test.mjs tests/credential-storage.test.mjs tests/stripe-payments.test.mjs tests/checkout-fulfillment-jobs.test.mjs
```

FC correction result: **110/110 passed**, concurrency 2, including all ten unchanged DC FC response scenarios. All tests use fresh in-memory or temporary DBs and mock network-facing Printine/Stripe/payment requests. No real carrier, DSFulfill or payment request is used.

## Type check and build

`pnpm exec next typegen` generated fresh-worktree RouteContext types in the initial implementation. For the FC correction, `pnpm typecheck`, `pnpm build` (Next 16.3.8, using a new isolated temporary PRINTINE_DB_PATH), changed-file ESLint and `git diff --check` all passed.

## Existing baseline limitations

Repository-wide lint has 12 pre-existing React refs/purity errors in unmodified `components/admin/PrintineOrderChanges.tsx` and one worker export warning. Baseline-file lint reproduced them. They are outside this task.

Baseline `package.json` requires editor SDK 0.1.19 while the lockfile importer says 0.1.18, so frozen install fails independently of this change. Local dependencies were installed with `--no-frozen-lockfile --lockfile=false`; both dependency files remain unchanged.

Coordinated FC/Gateway integration and browser acceptance remain with the parent task. This delivery performs no merge, deployment, remote migration, production credential/.dev.vars read, real policy seed or existing-data mutation.
