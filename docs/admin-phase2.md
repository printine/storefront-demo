# Admin Phase 2: payment protection, pricing and wallet footer

These changes add merchant payment protection, pricing defaults and a wallet footer. They do not enable automatic fulfillment payments or change customer Stripe Checkout.

## Payment protection

Settings → Security lets an active owner/admin enroll their own authenticator, download recovery codes, and change the store-wide mandatory manual-payment policy. The policy starts disabled; enrollment alone does not enable it. Changing the policy requires the current account password plus a fresh authenticator code. Setup expires after ten minutes and belongs to the initiating live admin session. Replacing an existing authenticator also requires the existing factor; account recovery requires the password plus an unused recovery code, retains the active factor until confirmation, and never disables mandatory protection.

The server implements RFC 6238 SHA-1 TOTP with six digits, a 30-second period and a one-step clock tolerance. Accepted counters advance atomically so the same or earlier code cannot be reused. Five failed verifications within five minutes cause a five-minute account-level verification lockout. TOTP secrets use the existing AES-256-GCM credential encryption key, with an encrypted purpose/user binding. Ten random 128-bit recovery codes are displayed only on generation and stored as user-bound SHA-256 hashes. Status responses and audit events contain no secret or recovery code. There is no password-only or helpdesk bypass for an active authenticator.

For protected manual payments, the confirmation dialog first exchanges one fresh TOTP for separate three-minute grants covering only the reviewed intents. Each random authorization is stored as a hash and bound to the authenticated user/session, policy/factor versions, specific local and remote order, App/workspace/environment, action, amount/currency and frozen payment body. Consumption and the payment's pending transition happen in one synchronous database transaction before any upstream request. A consumed or expired grant cannot execute again. On an uncertain result, a fresh OTP/grant is required while the original frozen body and upstream idempotency key are retained. A cached successful payment never executes again. Batch verification does not authorize later orders.

Existing payment support remains Sandbox-only. No unattended payment authorization, stored reusable payment approval, customer-payment verification, new wallet top-up flow, or developer subscription billing is introduced. Any future automatic-payment feature needs a separate authorization policy, limits and controls.

The additive schema includes the payment policy, encrypted per-admin credentials, rate-limit counters, hashed single-use grants, minimal security audit events and pricing configuration. Schema initialization uses the existing Node SQLite / Durable Object transaction infrastructure; old rows and financial records are preserved. Cloudflare deployments require the same persistent `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` already used by Printine API credentials. Local development can use the existing restricted credential-key file.

## Product pricing

See [Default product pricing](DEFAULT_PRODUCT_PRICING.md) for formula, decimal arithmetic, rounding and published SKU price contracts. Rules persist with optimistic version checks; no exchange rate is assumed. New Model draft SKUs receive individually calculated USD prices only where their published CNY API SKU price is complete. Merchants can override them. Existing prices and template-upgrade behavior stay intact.

Designer-product imports retain their current SKU mapping and use their own published CNY API price when available. Missing prices require manual pricing; the associated Model's price is not substituted. The current configuration contains only markup percentage, minimum markup amount, CNY per USD exchange rate, and rounding. Legacy reserve fields are ignored and removed on the next explicit settings save.

## Sidebar wallet

The existing Wallet link displays the last known available balance and environment for authorized owners/admins. It revalidates the current user and App/workspace/environment before a balance-only request, refreshes on focus, visibility and a 60-second interval, and responds to wallet refreshes, payments and connection/auth changes. Transaction history is not fetched for the footer. Snapshots live in memory only; cross-tab notifications carry no financial data. Unavailable refreshes label retained values as last known; identity changes clear them. Unsupported Production connections never display cached Sandbox funds.

## Verification

Run `pnpm typecheck`, scoped `pnpm exec eslint ...`, `node --test tests/*.test.mjs`, and `pnpm build` locally. Focused tests cover RFC vectors, invalid inputs/collisions, encrypted enrollment, policy persistence and step-up, recovery replay, lockout, frozen transaction bindings, expired/wrong-session grants, concurrent single-use consumption, idempotent uncertain-result retries, protected dialog behavior, per-SKU pricing/rounding/imports/overrides/persistence, read-only access, wallet identity changes and balance-only reads.

References: [RFC 6238](https://datatracker.ietf.org/doc/html/rfc6238), [RFC 4226](https://datatracker.ietf.org/doc/html/rfc4226), [OWASP Transaction Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html), and [OWASP Multifactor Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).

## Local verification result (2026-10-25)

- Complete repository suite: **611/611 tests passed**, no failures or skipped tests.
- Changed TypeScript/TSX/test files: scoped ESLint passed.
- Full project TypeScript check: `pnpm exec tsc --noEmit --incremental false` passed.
- Final `pnpm build` passed; both new settings pages and API routes are included.
- `git diff --check` passed.
- Browser acceptance used a separate disposable SQLite database and loopback mock Gateway on ports 3021/3039. Desktop and 390 × 844 views verified Settings navigation/back links, right-aligned saves, live pricing preview, invalid-rate save blocking and unsaved status, password/TOTP step-up dialog and cancellation, and the synthetic Sandbox wallet balance. Mobile document width and scroll width both measured 390px. Footer requests used only key introspection and the balance endpoint, without transaction-history reads.
- No real merchant factor was enrolled, policy changed, fulfillment payment executed, product published, or production data changed. At this local implementation checkpoint, no Phase 2 commit, push or deployment had been made. Temporary browser sessions and preview servers were closed after verification.

## Changed files

- `app/(admin)/admin/(protected)/settings/page.tsx`
- `app/(admin)/admin/(protected)/settings/pricing/page.tsx`
- `app/(admin)/admin/(protected)/settings/security/page.tsx`
- `app/api/admin/orders/printine-payments/route.ts`
- `app/api/admin/printine/fulfillment/route.ts`
- `app/api/admin/settings/pricing/route.ts`
- `app/api/admin/settings/security/route.ts`
- `components/admin/AdminShell.tsx`
- `components/admin/PricingSettings.module.css`
- `components/admin/PricingSettings.tsx`
- `components/admin/PrintineAccount.tsx`
- `components/admin/PrintineConnection.tsx`
- `components/admin/PrintinePaymentDialog.module.css`
- `components/admin/PrintinePaymentDialog.tsx`
- `components/admin/SecuritySettings.module.css`
- `components/admin/SecuritySettings.tsx`
- `components/admin/SidebarWalletBalance.module.css`
- `components/admin/SidebarWalletBalance.tsx`
- `components/admin/StoreProductEditor.tsx`
- `db/schema.sql`
- `docs/DEFAULT_PRODUCT_PRICING.md`
- `docs/admin-phase2.md`
- `lib/admin/auth-client.ts`
- `lib/admin/sidebar-wallet.ts`
- `lib/payment-security.ts`
- `lib/pricing.ts`
- `lib/server/db.ts`
- `lib/server/payment-security.ts`
- `lib/server/pricing.ts`
- `lib/server/printine-fulfillment.ts`
- `lib/server/printine-payments.ts`
- `lib/server/products.ts`
- `lib/server/totp.ts`
- `tests/admin-shell-summary.test.mjs`
- `tests/admin-ui-v2.test.mjs`
- `tests/helpers/payment-security.mjs`
- `tests/payment-security.test.mjs`
- `tests/pricing-imports.test.mjs`
- `tests/pricing-settings.test.mjs`
- `tests/pricing.test.mjs`
- `tests/printine-payment-ui.test.mjs`
- `tests/printine-wallet.test.mjs`
- `tests/security-settings-ui.test.mjs`
- `tests/sidebar-wallet.test.mjs`
- `tests/totp.test.mjs`
