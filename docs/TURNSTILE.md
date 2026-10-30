# Cloudflare Turnstile

Settings → Security → **Cloudflare Turnstile** controls the existing authentication entry points. The default is disabled; adding this feature does not activate protection or log out existing users. No dependency, separate authentication service or Cloudflare management API token is added.

## Configuration and activation

Create a **Managed** widget in the Cloudflare dashboard and allow the hostname displayed in settings. Widget type is a dashboard setting: this demo does not change it through account APIs or claim to detect it from Siteverify. Client rendering uses `interaction-only` appearance and starts verification only when the visitor submits a protected form.

Enter the public Site Key and a new Secret Key, select the protected actions and **Enable Turnstile**, then choose **Test and save**. A fresh `settings_test` challenge and the existing account-password step-up validate the candidate. The server consumes a single-use test grant bound to the exact credential fingerprint, administrator/session, environment/hostname and settings version before writing encrypted credentials. Activation and validation share one credential approval. The client performs an independent status read and reports activation only after that read sees the saved version.

**Test configuration** remains an optional test-only action. It does **not** save keys or enable protection. A successful standalone test issues a ten-minute, single-use validation grant for a later save; that separate save still requires a fresh account-password approval. The payment authenticator is not used for ordinary configuration saves. Key edits invalidate the client test result, and its expiry removes the result automatically. Test and save validates automatically when activation needs a new proof.

Initial activation, replacing an active credential, or expanding protected actions always needs a fresh matching test. Secret/configuration changes and disabling protection use the existing reauthentication guard. Failed validation leaves the active configuration intact; optimistic versions reject stale saves. No automatic enablement occurs merely from filling fields, testing, or saving disabled credentials.

The settings summary distinguishes **Not configured**, **Configured · protection off**, **Protection active**, and **Validation required**. Its state describes persisted configuration; **Unsaved changes** marks the draft separately. The `effective` status matches the server's hostname/credential validation, and `savedAt` plus version identify the latest stored change without exposing secrets. Each action shows whether the saved policy protects it. Enabled invalid configurations continue to fail closed. Development/Production scope and submit-time Managed verification are explained beside the controls.

- Site Key and policy flags are ordinary configuration.
- Secret Key is encrypted using the existing AES-256-GCM credential envelope, fresh IV and credential-specific authenticated context (environment, Site Key and hostname). Stored secrets never return through admin APIs. Blank saved fields retain the credential; explicit removal is available while disabling protection.
- `TURNSTILE_SECRET_KEY` may instead be a Worker Secret or read-only Secrets Store binding. Deployment-managed values override database credentials and are not editable/revealed in the UI. The existing master-key migration includes encrypted Turnstile credentials, including retained shadow database credentials.
- Development and Production have independent database rows. The server selects its environment from `PRINTINE_TURNSTILE_ENVIRONMENT`, or `NODE_ENV` when not explicitly configured; requests cannot select another environment. Set the production binding to `production`, and use separate keys/Workers for development. Production refuses Cloudflare's documented dummy keys.
- `STORE_PUBLIC_ORIGIN` supplies the expected hostname; the request Host header is not trusted for validation. Deployment requires a trusted HTTPS origin. Local development defaults to `http://localhost:3020`. A changed hostname or deployment-managed secret invalidates the current credential fingerprint and fails closed until repaired/tested.

## Enforcement and compatibility

The public `/api/turnstile/config?action=...` endpoint returns only the required flag, action, public Site Key, environment and expected Managed presentation. It never returns secret material or recovery keys.

| Settings flag | Protected server entry points | Expected action |
| --- | --- | --- |
| Customer login | `/api/store/account/login`, `/api/store/auth/token` | `customer_login` |
| Customer registration | `/api/store/account/register` | `customer_registration` |
| Forgot password | `/api/store/account/password-recovery` | `forgot_password` |
| Administrator login | `/api/admin/auth/login` | `admin_login` |
| Either customer login or registration | POST `/api/store/account/google/start` | `customer_google` |

Google start is protected if either customer flag is enabled, because Google can sign in or create a customer. Its legacy GET start works only when both flags are off; it cannot bypass the protected POST. PKCE, state-cookie, callback validation and Google identity handling are preserved. Native clients must obtain a fresh challenge from an allowed web origin when Customer login is protected; access-token usage, refresh and logout remain unchanged.

Each protected request calls Cloudflare Siteverify on the server. It requires `success: true`, the exact trusted hostname/action, and a challenge timestamp within five minutes (with only a small allowance for future clock skew). Token format/length is bounded. An atomic hash-only claim rejects local replay and concurrent reuse before making the verification call, including tokens spent on an unsuccessful or interrupted request. There is no retry that reuses a token after an uncertain outcome. A fresh client token is required.

Siteverify timeouts, HTTP/JSON failures, invalid tokens and metadata mismatches all reject the action; none creates a session, customer or recovery email. Request/secret values and raw provider errors are not logged. Siteverify receives the configured secret, response token, optional Cloudflare connecting IP and a per-call UUID over HTTPS, with redirects forbidden and a ten-second timeout. Additional verification quotas limit one client identity to 50 and the store to 500 calls per five minutes; identifiers are hashed and expired records are pruned. Existing password and recovery rate limits remain in place.

The client obtains a token immediately before submission, handles script/challenge errors, resets expired tokens and cancels pending challenges when unmounted. It does not cache a token for another request. Disabled protection does not load the Cloudflare widget script. Ordinary authenticated admin/store APIs, Stripe Checkout, product editing, fulfillment requests, payment 2FA, account sessions and guest checkout are not gated by Turnstile. The public read-only admin demo retains its existing restrictions.

## Administrator recovery

Before enabling **Administrator login** protection, a server operator must configure an independent, unused `TURNSTILE_ADMIN_RECOVERY_KEY` Worker Secret (or read-only Secrets Store binding). Use at least 32 random characters, preferably 32 random bytes encoded as hex/base64url, and retain it securely outside the browser. The UI exposes only whether an unused recovery key is available. No automatic Secret Store write is implemented.

Keep an authenticated administrator session open while testing/activating. If verification later prevents administrator sign-in:

1. From a trusted terminal, run `node scripts/recover-turnstile.mjs` in the checkout. Verify the store origin, then enter the deployment recovery key, active owner email/password and a fresh authenticator code if that owner is enrolled. Secret prompts do not echo; never put these values in shell arguments or URLs.
2. The same-origin bounded recovery endpoint verifies the unused deployment key, existing owner password/rate limits and existing TOTP/replay checks. It uses a short-lived server-internal verification session and always removes it; no session/cookie is returned to the caller.
3. One transaction consumes the recovery key fingerprint, disables **only** the administrator Turnstile flag and records `turnstile_admin_recovery:<environment>` in the security audit log. Customer protections and payment 2FA remain intact. Cloudflare verification is intentionally not needed for this explicit operator-authenticated recovery; provider failure alone never triggers it.
4. Sign in normally, repair/test the configuration, and rotate the consumed deployment recovery key. Re-enabling administrator protection requires an unused key and a fresh successful configuration test. A network failure can make the CLI outcome uncertain: inspect normal sign-in and audit state before retrying.

Recovery is rate-limited to five attempts per client identity and 20 store-wide per five minutes, plus the existing password/TOTP limits. A key can be used once in each deployment environment and its hash is retained to prevent reuse. Recovery requires a working Worker/database, access to its deployment secrets, and the original master key if TOTP is configured. Infrastructure or lost-master-key failures require the existing operator restoration process; recovery does not bypass those controls or reset passwords/authenticators.

## Testing and current limits

Automated tests mock Siteverify and use synthetic credentials/isolated databases. They cover activation grants, enabled/disabled states and flags, replay/concurrent reuse, hostname/action/age checks, provider failures, environment separation, credential replacement/rotation, reauthentication, positive authentication, Google/native entry points, ordinary API compatibility, operator recovery/TOTP preservation and client expiry/script failures. No real widget key, administrator credential, production database or real recovery operation is used by tests.

Cloudflare dummy widgets are useful for client rendering tests but use synthetic token behavior. Production refuses them. The strict hostname/action/age checks and local replay guard are never relaxed for dummy tokens; use an actual development widget for a full configuration test. This implementation does not silently substitute dummy or fallback keys.

References: [server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), [widget configuration](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/), [Cloudflare testing keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/). The five-minute lifetime, single-use semantics and widget rendering options follow those APIs; environment, storage, activation and recovery controls are application policy.

## Verification results — 2026-10-25

- Complete regression: **705/705 passed** (`node --test --test-timeout=20000 tests/*.test.mjs`), including 14 new server tests and three widget tests.
- TypeScript, scoped ESLint and `git diff --check`: passed.
- Cloudflare/OpenNext production build: passed in an isolated checkout without local environment files or database files. Wrangler `deploy --dry-run` passed; no upload or deployment was performed.
- Browser: Settings → Security navigation, blank secret fields, disabled unconfigured testing, administrator recovery prerequisite, centered credential reauthentication/cancellation, and desktop/390px mobile layout checked. Disabled forms did not load Cloudflare challenge frames.
- Real Siteverify acceptance was not exercised: no actual widget credentials were supplied. No configuration, recovery operation, existing password or provider credential was changed. Protection remains disabled until explicitly configured, successfully tested and saved.

## Settings reliability follow-up — 2026-10-25

- Added a single **Test and save** operation with one existing credential reauthentication, followed by an independent saved-status read. Failed tests retain the active configuration; optional test-only grants still expire and remain single-use.
- Added persisted/effective status, saved version/time, unsaved draft indicators and per-action status. No credentials, protection flags or production records were changed by this follow-up.
- Complete regression: **714/714 passed**, including 17 server Turnstile tests and five settings UI tests. TypeScript, scoped ESLint and `git diff --check` passed.
- Cloudflare/OpenNext build and Wrangler `deploy --dry-run` passed in an isolated checkout. No upload or deployment was performed.
- Local desktop and 390px mobile layouts were checked. Production was inspected read-only: version 0, no configured key pair, disabled protection. This establishes the current stored state; it does not establish why an earlier configuration attempt did not persist. Real widget credentials were unavailable, so live Siteverify/activation acceptance remains unverified.

## Changed files

The checkout contains prior uncommitted work. These files changed for Turnstile relative to the captured starting working tree; no unrelated changes were restored or staged:

- `app/(admin)/admin/(protected)/settings/page.tsx`
- `app/(admin)/admin/(protected)/settings/turnstile/page.tsx`
- `app/(admin)/admin/login/page.tsx`
- `app/(store)/account/page.tsx`
- `app/api/admin/auth/login/route.ts`
- `app/api/admin/auth/turnstile-recovery/route.ts`
- `app/api/admin/settings/turnstile/route.ts`
- `app/api/store/account/google/start/route.ts`
- `app/api/store/account/login/route.ts`
- `app/api/store/account/password-recovery/route.ts`
- `app/api/store/account/register/route.ts`
- `app/api/store/auth/token/route.ts`
- `app/api/turnstile/config/route.ts`
- `components/PasswordRecoveryForm.tsx`
- `components/TurnstileChallenge.tsx`
- `components/admin/TurnstileSettings.module.css`
- `components/admin/TurnstileSettings.tsx`
- `db/schema.sql`
- `docs/PASSWORD_RECOVERY.md`
- `docs/SECURE_CREDENTIAL_STORAGE.md`
- `docs/TURNSTILE.md`
- `lib/admin/auth-client.ts`
- `lib/server/admin-route.ts`
- `lib/server/credential-bindings.ts`
- `lib/server/credential-migration.ts`
- `lib/server/credential-reauth.ts`
- `lib/server/db.ts`
- `lib/server/turnstile.ts`
- `lib/store.ts`
- `lib/turnstile.ts`
- `scripts/recover-turnstile.mjs`
- `tests/admin-login-ui.test.mjs`
- `tests/password-recovery.test.mjs`
- `tests/turnstile-widget.test.mjs`
- `tests/turnstile.test.mjs`

## Browser verification diagnostics

Client failures retain only documented six-digit Cloudflare error codes in controlled messages. The UI distinguishes invalid Site Keys, unauthorized hostnames, disabled widgets, browser/challenge rejection, iframe loading and clock/cache errors. Unknown provider payloads are never echoed or logged. A browser challenge failure occurs before server-side Secret Key validation; it does not establish that the Secret Key is wrong. Explicit retries create a fresh widget, while failures and cancellation never bypass Siteverify or save configuration.

The follow-up passed **717/717** automated tests, including password approvals with an enrolled payment authenticator, preservation of failed TOTP attempt counters, role/session/scope/replay constraints, unchanged payment/recovery checks, and sanitized browser error categories. Local browser inspection confirmed a password-only settings dialog and cancellation without any saved mutation. Real Cloudflare challenge acceptance still requires a user-operated test with the actual widget.


## Native App verification host

`GET /api/turnstile/app?action=customer_login|customer_registration&state=<32 lowercase hex>&lang=en|zh-CN` hosts the Managed widget on the configured store origin. It reuses the existing public action configuration and is available only while that action requires verification. Invalid/duplicate parameters fail with 400; a disabled action fails with 409. The page never accepts credentials, calls authentication endpoints, issues sessions, or changes security settings.

The Flutter App first reads `/api/turnstile/config`, and opens this page in its existing WebView only when required. A fresh token is returned in memory through `PrintineVerification.postMessage` with version, action and the per-attempt state. The App submits it as `turnstileToken` to the existing protected endpoint; only that endpoint's Siteverify result authorizes the request. Token failures are never treated as disabled protection. No token is stored or placed in a URL. Registration followed by native login uses distinct registration and login tokens. The page prevents cache/referrer leakage and permits only the official Cloudflare widget script/frame.

Deploy this route before enabling App-facing protection. No new keys, dependencies, hostname allowance or protection bypass is introduced; the existing store hostname must already be authorized in Cloudflare. Ordinary Web forms are unchanged. Synthetic contract tests live in `tests/app-turnstile.test.mjs`; real interaction requires a user-controlled enabled environment and actual iOS/Android verification, without changing production settings for QA.
