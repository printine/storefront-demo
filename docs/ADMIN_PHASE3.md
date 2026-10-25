# Store Admin Phase 3

The existing light admin, storefront, orders, checkout, product upgrades and merchant payment protection remain in place. Database changes are additive and use the existing SQLite / Durable Object database; no financial records or email credentials are seeded.

## Operational dashboard

`lib/server/attention.ts` classifies actual orders into disjoint priorities: failed submissions/payments, uncertain payments, outstanding manual Printine payments, then paid orders awaiting fulfillment. Product upgrades are counted per product using the same connected App/environment eligibility as the Products filter. Verified processing failures are deduplicated by webhook event and disappear after a later successful retry. Links use the same filters on Orders, Products and Webhook Logs.

When no Printine App is connected, a compact dashboard reminder links directly to API Connection. That settings page includes a link to Printine Developer Center to obtain an App API key. Verification and payment dialogs are explicitly centered within the viewport, including on mobile.

Wallet insufficiency compares a recent verified account snapshot with matching, reviewed, still-unpaid quotes. App, currency and environment must match; cancelled or superseded quotes are excluded. Missing or stale balances are warnings, not asserted shortages. These account/product/event counts are separate from distinct order counts.

## Gross profit

The Today / 7d / 30d reports are UTC paid-order cohorts: select orders by successful customer `paid_at`, then include their currently confirmed refunds and direct costs, even if those occurred later. This demo supports Stripe test payments and Printine Sandbox fulfillment; the report explicitly labels that environment.

Revenue uses verified Checkout captures and server-side Stripe reconciliation. Capture and refund balance transactions provide recorded Stripe fees, including fee adjustments where returned. Verified refund/dispute webhooks queue reconciliation; a merchant can also refresh the latest 50 paid orders. Jobs are leased, persistent, retried with backoff and do not submit fulfillment payments.

Printine costs use confirmed funding captured minus refunded amounts from each fulfillment group's verified receipt. Partial fulfillment groups are evaluated separately. Fully cancelled orders with retained customer payment require refund review. Disputed or mismatched payments, unsettled funding, missing fee/refund records, incomplete store-fulfilled costs or missing currency conversion evidence keep gross profit and margin incomplete. More than 100 Stripe refunds stay incomplete rather than silently truncating.

Reports use USD. `recordDirectCost` accepts actual referenced direct-cost records; a store-fulfilled goods record must be explicitly final. `recordFinancialConversion` accepts an actual conversion reference and exact source/settled amounts for a source record, never a guessed rate. These are internal integration helpers, not automatically generated bookkeeping. Direct costs must not duplicate amounts already captured by Printine. Retail pricing settings are never used for financial reporting. Confirmed amounts remain visible by original currency when a conversion is missing.

## Email notifications

Settings → Notifications provides Email Notifications and paginated Email Delivery Logs. Email is disabled until a merchant saves a complete provider/sender configuration and explicitly enables it. Customer and administrator preferences are separate. Test emails use the saved configuration and an explicit recipient; saving settings itself sends nothing.

The SMTP adapter uses Nodemailer with port 465 TLS or port 587 STARTTLS, certificate verification, bounded timeouts, no URL/file message access, and no transport logging. The optional Resend adapter uses its fixed HTTPS API. `emailProviders` is the small trusted-adapter extension point. Credentials use the existing server-side AES-GCM protection and masked settings DTOs. Changing an SMTP destination requires a fresh password.

English templates cover order/payment confirmation, fulfillment updates, shipping, cancellation and confirmed refunds, plus administrator paid-order/payment-required/failure/wallet/webhook alerts. They contain controlled status text and escaped content. Guest links point to the existing tracking page; no guest access token is invented. Enabling notifications does not replay historical order creation or refunds. Resolved operational alerts are suppressed before dispatch.

Business handlers only enqueue an outbox record. Queue/delivery failures cannot roll back a successful order or payment. Delivery keys are unique per event, template and recipient. Persisted leases prevent simultaneous workers from claiming the same message. Automatic retries have exponential backoff and stop after five attempts. Local Node uses a resumable background timer; Cloudflare reuses the existing Durable Object alarm and internal jobs endpoint.

SMTP cannot guarantee exactly-once acceptance after a lost connection. Ambiguous/interrupted attempts are marked **Outcome uncertain**, never blindly resent. Resend reuses the exact frozen payload and delivery idempotency key; retries stop conservatively at 23 hours, within its documented 24-hour key lifetime. Sent/uncertain messages cannot be manually replayed. Settings changes suppress pending messages; safe failed/suppressed retries require the current provider, sender and preferences to match. Logs distinguish provider acceptance from inbox delivery and omit credentials and message bodies.

Provider references: [Nodemailer SMTP](https://nodemailer.com/smtp), [Resend idempotency](https://resend.com/changelog/idempotency-keys), [Stripe balance transactions](https://docs.stripe.com/api/balance_transactions/object).

## Pricing and compatibility

See [Default product pricing](DEFAULT_PRODUCT_PRICING.md). Only markup percentage, minimum markup amount, CNY per USD and rounding remain. Legacy reserve fields are ignored on read and disappear on the next explicit save. Published API SKU prices are used independently for every supported import SKU. Manual prices, edited merchant prices, upgrades, order snapshots and checkout remain independent.

Settings retain existing features and add Commerce → Pricing, Notifications → Email Notifications / Email Delivery Logs, and Security → Authentication / Printine Payment 2FA. Authentication reuses the existing password/profile endpoint; the prior security URL remains compatible. Back links stay above the heading and save actions stay on the right.

## Verification

Targeted tests: `node --test tests/dashboard-financials.test.mjs tests/email-notifications.test.mjs tests/checkout-worker-alarm.test.mjs tests/pricing*.test.mjs`.

Full regressions: `node --test tests/*.test.mjs`; type checking: `pnpm typecheck`; changed-file ESLint; isolated `pnpm build:cloudflare` and Worker dry-run. Email provider calls are mocked in automated tests. No real test message, fulfillment payment, production financial mutation or deployment is part of this change.
