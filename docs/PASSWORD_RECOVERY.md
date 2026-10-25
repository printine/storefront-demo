# Customer password recovery

`/forgot-password` now requests a recovery email. `/reset-password` validates the private link and accepts a new password plus confirmation. Both pages reuse the storefront account presentation. Sign-in, registration, Google OAuth and guest checkout retain their existing behavior. Administrator password recovery is a separate feature and is not changed here.

## Configure email

Save a sender identity and SMTP or Resend credentials in **Settings → Notifications → Email Notifications**. Credentials use the existing server-side encrypted storage or deployment bindings. `STORE_PUBLIC_ORIGIN` must name the trusted public store origin (HTTPS in deployment, loopback HTTP in local development). Recovery links never derive their destination from the incoming Host header.

Account security emails use the configured provider even when commerce notification preferences are off. With no usable provider/sender configuration, recovery shows a store-wide unavailable message and a contact/sign-in path instead of claiming that email was sent. Google-only accounts continue to use Google sign-in; a public recovery request does not silently add a password to them.

The existing Email Templates page has an **Account security** group with English defaults for `password_reset` and `password_changed`. These share branding, sanitization, preview, optional plain text, default restoration and test delivery with other events. Reset variables are `{{reset_url}}` and `{{reset_minutes}}`; confirmation exposes `{{account_url}}`. Preview/test messages contain sample data only. Reset URLs are prohibited in email subjects.

## Request, delivery and reset

- `GET /api/store/account/password-recovery` returns only global availability, never account or provider credentials.
- `POST /api/store/account/password-recovery` accepts `{ "email": "..." }`. When Forgot password protection is enabled in [Cloudflare Turnstile settings](TURNSTILE.md), include a fresh `turnstileToken`; the server validates it before processing recovery. Requests are bounded to 4 KiB. It returns the same 202 message for eligible, unknown, disabled and Google-only identities. Actual rendering/encryption work also runs for all these cases. Invalid input, global rate limits and provider unavailability return controlled errors without revealing whether an account exists.
- The existing asynchronous email outbox dispatches recovery messages. It retains its SMTP ambiguity safeguards, provider idempotency keys, delivery logs and retry limits. Expired, replaced, consumed or otherwise invalid reset messages are suppressed before sending and cannot be manually replayed through logs.
- The link contains a 256-bit random token in the URL **fragment**, not the query string. The browser removes that fragment from its current history entry and sends the token only in bounded POST bodies. Recovery pages/APIs use `no-referrer`, and API responses use `no-store`. Normal HTTP access URLs therefore contain no reset token. Links are not consumed by GET requests or mail scanners.
- `POST /api/store/account/reset-password` accepts `{ "action": "check", "token": "..." }` to inspect a link without consuming it, or `{ "token": "...", "password": "...", "confirmation": "..." }` to complete recovery. No customer identity or token is returned.
- Tokens expire after 15 minutes and are bound to the customer, current email and password fingerprint. Consumption, password update, browser/native session revocation, removal of all older reset authorizations and login-lock cleanup share one synchronous transaction. Two concurrent redemptions can commit only one change.
- Passwords follow the existing 12–128-character policy and scrypt hashing. Confirmation must match, and the existing password cannot be reused. Recovery never signs the user in automatically. The success action reloads the sign-in page to clear cached client account state.
- A confirmation email is queued after a successful change. Its delivery failure cannot reverse the new password. Changing the password or email through another existing path also invalidates older links through their bound fingerprints.

## Storage and limits

`customer_password_resets` contains only a token hash, customer ID, email/password fingerprints, timestamps and consumption state. The raw bearer token never appears in that table, ordinary API responses, email subjects or delivery log projections. Real account-security email bodies are encrypted with the existing AES-256-GCM envelope before being placed in `email_deliveries.message_json`; additional authenticated context binds delivery ID and event. The existing verified master-key migration covers pending encrypted email bodies. Bodies are decrypted only inside the server-side delivery worker and their ciphertext is removed after successful sending or invalidation.

Recovery request limits are three accepted requests per submitted email per hour, with a 60-second cooldown; ten requests per client identity per 15 minutes; and a store-wide ceiling of 100 per 15 minutes. Email-based suppression uses the same generic acknowledgment for all submitted identities. Verification is limited to 30 attempts per client identity and 300 store-wide per 15 minutes. Client identity uses Cloudflare's connecting IP header, or a shared fallback when unavailable; only its hash is persisted. Rate bucket expiry is bounded. Recovery maintenance removes expired email ciphertext and deletes reset hashes more than seven days after expiration.

The schema additions preserve Node SQLite and the existing Durable Object SQLite adapter. No D1 migration, second sending service, new dependency or Printine API contract is introduced.

The design follows the [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) for generic responses, random expiring tokens, request limits, session invalidation and normal sign-in after recovery. Provider configuration and mailbox security remain deployment responsibilities.

## Verification

`tests/password-recovery.test.mjs` covers unavailable providers, generic responses, no plaintext tokens, atomic single use and races, Node/Durable Object session revocation, token expiry, disabled/changed identities, replacement, request limits, asynchronous retries/idempotency, expired-email suppression, password validation, request bounds/origin checks, trusted URLs, queue rollback, order-email opt-outs, failed confirmations, key rotation, missing ciphertext and cleanup. These tests use isolated databases and the existing mocked provider adapter; no real email is sent and no existing customer password is changed.

Browser verification covers desktop/mobile recovery, availability feedback, invalid-link handling, fragment removal, return to sign-in and the new security template preview. The actual local store has no usable email provider configured; it correctly reports recovery unavailable. Full mailbox delivery was not performed. No deployment was run.

### Results — 2026-10-25

- Recovery tests: **17/17 passed**. Full regression suite: **688/688 passed**.
- TypeScript and recovery-file ESLint: passed. `git diff --check`: passed.
- Final Cloudflare/OpenNext production build: passed in the isolated verification checkout without local secrets or database files.
- Browser: desktop and 390px mobile checks passed; the fragment was removed, invalid links led to a fresh request, the sign-in return path worked, and Account security templates rendered with sample data. The current local provider remains unconfigured.

### Changed files

Compared with the captured starting working tree, this feature changed or added the following files; earlier admin, pricing, credential and account-theme work remains present:

- `app/(store)/account/AccountAuthFrame.tsx`
- `app/(store)/account/page.tsx`
- `app/(store)/forgot-password/layout.tsx`
- `app/(store)/forgot-password/page.tsx`
- `app/(store)/reset-password/layout.tsx`
- `app/(store)/reset-password/page.tsx`
- `app/api/store/account/password-recovery/route.ts`
- `app/api/store/account/reset-password/route.ts`
- `components/PasswordRecoveryForm.module.css`
- `components/PasswordRecoveryForm.tsx`
- `components/admin/EmailNotifications.tsx`
- `components/admin/EmailTemplates.tsx`
- `db/schema.sql`
- `docs/EMAIL_TEMPLATES.md`
- `docs/PASSWORD_RECOVERY.md`
- `docs/SECURE_CREDENTIAL_STORAGE.md`
- `lib/email-notifications.ts`
- `lib/email-template-catalog.ts`
- `lib/password-recovery.ts`
- `lib/server/credential-migration.ts`
- `lib/server/db.ts`
- `lib/server/email-outbox.ts`
- `lib/server/email-template-renderer.ts`
- `lib/server/email-templates.ts`
- `lib/server/password-recovery-state.ts`
- `lib/server/password-recovery.ts`
- `tests/email-templates.test.mjs`
- `tests/helpers/phase3-fixture.mjs`
- `tests/password-recovery.test.mjs`
