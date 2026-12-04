# Storefront fulfillment payment contract adaptation — P0.2

Implementation date: 2026-12-04. Baseline: `0830d08`; branch: `codex/shipping-duty-storefront-20261204`.

## Approved contract and scope

The approved FC design package is `shipping-duty-phase0-p0.2-2026-12-03`, especially `CONTRACT-DELTA.md`, `contracts.schema.json` (`McQuote`, `PublicFee`, `McPaymentQuoteResponse`, `PaymentRequest`), `module-examples.json`, and Phase 1 `COORDINATION.md`. The FC generated `shared/fulfillment-quote-v2.ts` is the type reference. This repository keeps a local consumer projection and performs runtime validation; it does not calculate FC prices or MC FX conversions.

Only existing Printine fulfillment payment review/confirmation is adapted. Connections must still be `development`, and receipts must still be simulations. No retail checkout shipping price, editor, catalog, OAuth, connection architecture, Live capability, deployment, remote migration, or existing data is changed.

## Decisions

- The trusted upstream quote's `pricing_contract_version: 2` and `contract: printine.fulfillment-quote.v2` select the new reader. Malformed or partly marked v2 records fail closed. The Storefront browser cannot enable pricing. FC/MC own the default-off `FULFILLMENT_QUOTE_V2_ENABLED` flag; this change sets no enabling value and introduces no separate Storefront feature switch.
- The v2 payment-quote envelope uses `order_id`, `current_order_version`, `quote`, `can_pay`, `reason`. Eligibility is dynamic and remains outside the frozen quote. A payable v2 response requires `can_pay=true`, `reason=null`, matching order version and an unexpired published quote. It does not require legacy `funding`/`order_version` fields absent from the approved v2 envelope.
- USD `other_minor` must equal duty prepaid plus handling prepaid. It is a subtotal alias, not another charge. USD payable equals products + commercial shipping + both prepaid fees. CNY source totals and per-parcel prepaid sums must agree. Runtime validation also checks safe bounded integers, exact fee coverage, unique parcels/fee types, responsibility/compliance/payable state, FX metadata and expiry ordering. No product or tax pricing engine is duplicated.
- Reviewed `included` fees may retain `estimated_cny_minor=null`, `calculation_status=not_calculated`, `prepaid_cny_minor=0`, with complete liability/compliance/payable status. The UI says “Included · amount not calculated”; it does not present null as zero assessed tax. Accurate prepayment still requires a computed amount. Unknown responsibility, incomplete compliance, recipient unknown amounts and transport-only projections cannot become payable intents.
- Freeze the full USD quote and the payment body in existing `quote_json`/`payload_json` columns. No schema migration is needed. The body binds USD quote ID/version, order version, FC quote ID, immutable FC source hash, USD amount/currency and explicit acceptance. Same identity with changed quote content is rejected. A new quote creates a separately confirmed intent, never edits the old amount.
- New v2 confirmations require browser `acceptedQuote=true`, then re-read upstream eligibility and compare the complete frozen quote (including FX and source hash). Changed/expired quotes require a new review and confirmation. The UI offers “Reload quotes for confirmation” after a failed payment. Review and reload never pay automatically.
- `pending`/`unknown` intent recovery precedes new-operation eligibility/expiry checks. It replays the exact original body and idempotency key, including legacy requests, even if the upstream feature is closed or the quote has expired. A locally succeeded payment returns its existing result. Sandbox/App/order permissions and fresh payment TOTP grants remain required as before. Legacy snapshot metadata accepted by the old reader remains readable.
- TOTP bindings continue to include actor, session, policy/factor versions, local/remote order identities, App/workspace/environment, amount/currency and the entire immutable body. Source hash/version tampering invalidates the grant. Existing receipt identity/request-key/quote/version/currency/amount/simulation checks remain mandatory. If a receipt also carries v2 source/contract metadata, contradictory fields are rejected as an uncertain outcome. P0.2 does not define a replacement receipt DTO; the source binding is mandatory in the outgoing PaymentRequest.
- Recheck unresolved payment state inside the intent-creation transaction so a payment starting during a quote read cannot be replaced with a new intent.

## API and export inventory

Existing upstream paths remain:

- `GET /v1/orders/{order_id}/payment-quote`: approved v2 MC envelope/quote, legacy response when upstream feature remains off.
- `POST /v1/orders/{order_id}/payments`: v2 body has `contract`, `pricing_contract_version`, `request_key`, `quote_id`, `quote_version`, `order_version`, `fc_quote_id`, `quote_snapshot_hash`, `amount_minor`, `currency: USD`, `accepted_quote: true`. The idempotency header equals the frozen request key. Legacy inflight bodies are replayed unchanged.

Existing local path: `POST /api/admin/orders/printine-payments`.

- Review DTO unchanged: `{action:"review",orderIds,fulfillmentOrderId?}`.
- Authorize DTO unchanged: `{action:"authorize",intentIds,code}`.
- Pay DTO: `{action:"pay",intentId,acceptedQuote:true,authorizationToken?}` for v2. Legacy requests retain the previous shape. Client amount, currency, source hash, order IDs or pricing overrides are rejected.

Exports:

- `lib/printine-payments.ts`: `FULFILLMENT_QUOTE_CONTRACT`, `LegacyPaymentQuote`, `UnifiedPaymentQuote`, `FulfillmentFee`, `PaymentQuote`, `PaymentReview`, `PaymentResult`, `isUnifiedPaymentQuote`, `paymentQuoteAmount`, existing `fulfillmentMoney`.
- `lib/server/fulfillment-payment-quote.ts`: `validPaymentQuote`, `quoteTime`, `canonicalPaymentQuote`, `paymentBodyForQuote`, `frozenPaymentMatches`. Consumer validation/identity helpers only.
- `lib/server/printine-payments.ts`: existing `requirePaymentAdmin`, `reviewPrintinePayments`, `payPrintineIntent`; the last accepts `acceptedQuote` in its existing authorization context.
- No new HTTP route, DB table/column, SQL migration or external dependency.

## Targeted and related tests

Passed 107/107 with test concurrency 2:

```sh
node --test --test-concurrency=2 tests/printine-payments.test.mjs tests/payment-security.test.mjs tests/printine-payment-ui.test.mjs tests/printine-connection.test.mjs tests/printine-wallet.test.mjs tests/credential-storage.test.mjs tests/stripe-payments.test.mjs tests/checkout-fulfillment-jobs.test.mjs
```

Coverage includes v2 prepaid/included quotes, alias arithmetic, incomplete/transport-only rejection, source/FX/order/expiry changes, explicit HTTP confirmation, immutable body and TOTP bindings, unknown/paid original idempotency, contradictory receipts, legacy metadata, Sandbox/Live rejection, batch concurrency and existing customer checkout/credential protections. Fixtures are synthetic; DBs are new in-memory or temporary databases. Network-facing payment/Printine/Stripe calls in these tests are mocked, not real payment or carrier calls.

## Type check and build

- `pnpm exec next typegen`: passed. Needed in this fresh worktree to generate the repository's `RouteContext` types.
- `pnpm typecheck`: passed after type generation.
- `pnpm build`: passed (Next 16.3.8). Build used a new isolated temporary `PRINTINE_DB_PATH`; no existing database was opened.
- `git diff --check`: passed.

## Lint

ESLint passed for every changed TypeScript/TSX/MJS file. Repository-wide lint still reports 12 pre-existing React refs/purity errors in unmodified `components/admin/PrintineOrderChanges.tsx` and one pre-existing anonymous-default-export warning in `cloudflare/worker.mjs`. Linting `git show HEAD:components/admin/PrintineOrderChanges.tsx` through stdin reproduced the same 12 errors. Those unrelated files remain unchanged.

## Dependency and integration limits

The baseline `package.json` requires `@printine/pod-editor` 0.1.19 but the checked-in lockfile importer says 0.1.18, so `pnpm install --frozen-lockfile` fails before this change. Dependencies were installed locally with `pnpm install --no-frozen-lockfile --lockfile=false`; neither dependency file changed. This is an existing reproducibility issue for the main agent to track separately.

This delivery verifies the Storefront consumer locally. Coordinated FC/MC/Gateway integration and browser acceptance against their final v2 implementation remain with the parent integration task. No real carrier/DSFulfill/payment API, production credential, `.dev.vars`, real policy seed, remote migration or deployment was used.
