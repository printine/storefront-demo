# Secure credential storage

## Scope and architecture

The checked-in Cloudflare deployment uses **one Durable Object with SQLite** (`STOREFRONT_DATABASE`, `demo-v1`), not a D1 binding. Local development uses Node SQLite. The credential hardening preserves that architecture, existing settings and business APIs. `D1CredentialStore` is a small optional adapter for D1-based forks; it does not add a D1 binding or move application data.

There are two server-side credential sources. Deployment-managed credentials take precedence over encrypted database credentials. The admin UI shows the source and configured status, keeps saved password fields blank, and never offers a reveal action. Deployment-managed values have no suffix shown and cannot be replaced or removed through the admin UI. Database credentials can be replaced or explicitly removed on save. Ordinary preference saves preserve existing credentials.

## Deployment-managed sources

Worker Secrets can be supplied as string bindings. Secrets Store bindings use the same names and their asynchronous `get()` reader. The Worker resolves only the allowlisted bindings into request-local AsyncLocalStorage before executing Next handlers or background alarms. No Cloudflare management token, account API call, or automatic Secrets Store write is involved.

| Binding | Purpose |
| --- | --- |
| `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` | Required in deployed environments: 32 random bytes, encoded as 64 hex characters or standard base64. Keep in a Worker Secret, never `vars`. |
| `PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION` | Non-sensitive identifier, default `v1`. |
| `PRINTINE_CREDENTIAL_PREVIOUS_KEYS` | Optional Worker Secret containing a JSON map of up to five previous version identifiers to encoded keys. |
| `PRINTINE_APP_API_KEY` | Managed Printine connection credential. Use **Verify connection** to record non-secret App/workspace/environment metadata before use. |
| `PRINTINE_WEBHOOK_SECRET` | Managed Printine webhook verification secret, scoped to the verified connection. |
| `GOOGLE_CLIENT_SECRET` | Managed Google OAuth secret. `GOOGLE_CLIENT_ID` can also be deployment-managed. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Managed Stripe test-mode credentials; the existing test-only payment restriction remains. |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | Managed SMTP authentication. Also configure `SMTP_HOST` and `SMTP_PORT` (465 or 587); the UI cannot redirect managed SMTP credentials to another destination. |
| `RESEND_API_KEY` | Managed email API credential. |
| `TURNSTILE_SECRET_KEY` | Optional managed Turnstile verification secret for this deployment; dynamic keys use encrypted storage instead. |
| `TURNSTILE_ADMIN_RECOVERY_KEY` | Independent single-use operator recovery credential. Never returned to browser settings; see [Turnstile recovery](TURNSTILE.md#administrator-recovery). |
| `PRINTINE_TURNSTILE_ENVIRONMENT` | Non-sensitive environment selector: `development` or `production`. |

For local development only, the original `<database-path>.credentials.key` remains supported with mode 0600. Decryption never creates a missing key file. Production and Durable Object execution refuse a local-file fallback. Losing the master key cannot be repaired by generating a different key: restore the original key or reconfigure the affected provider through the authorized recovery process.

References: [Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/), [Secrets Store bindings](https://developers.cloudflare.com/secrets-store/integrations/workers/), [Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/).

## Encrypted database format

Every new credential write uses Web Crypto AES-256-GCM, a new random 96-bit IV, and a 128-bit authentication tag. A JSON envelope stores `v`, `alg`, `kid`, `context`, `iv`, and `ciphertext` (including the tag); it contains no secret hint. Additional authenticated data binds application identity, envelope format, credential context and key version. Credential contexts bind Printine App/workspace/environment, webhook App/environment, integration/provider identity, SMTP destination, TOTP user, security-email delivery ID/event, or Turnstile environment/Site Key/hostname as applicable.

Encryption is asynchronous and round-trip verified **before** a database write. The existing synchronous SQLite transaction code reads the same authenticated format using Node's AES-GCM implementation. Async Web Crypto decryption is used by migration and the D1 adapter. Legacy authenticated ciphertext remains readable with explicitly retained keys for a controlled migration; it is never treated as verified context-bound data.

The optional D1 adapter uses `secure_credentials`, with a trusted server-provided store identifier in every lookup and authenticated context. It supports optimistic version checks, verified replacement, deletion tombstones that prevent stale recreation, and rotation. `read()` returns a secret to trusted server code only: never serialize its result to a client. Adapter authorization must come from the caller's existing authenticated server context. Metadata is limited to non-sensitive provider/label fields. Rotation prepares all decryptions before changing records and reports conflicts; retain old keys until all records are verified on the active key.

## Reauthentication and logging

Credential mutations require an active owner/admin session, same-origin mutation protection, a fresh account password confirmation. The payment authenticator is not required or consumed for ordinary provider settings, including Turnstile. Migration is owner-only. Turnstile configuration/test mutations participate in the same reauthentication guard. A successful check grants one operation scope for three minutes, bound to the current user and session; only its hash is persisted and consumption is atomic. Changing the authenticator invalidates outstanding credential grants. This grant does not authorize fulfillment payments. Payment authorization, payment-protection changes, authenticator management, operator recovery and customer Stripe Checkout keep their existing controls.

Audit events contain only actor/action/timestamp. Stored credentials and provider request bodies are not logged. Printine and Stripe transport/provider errors are mapped to controlled messages rather than propagating untrusted text. SMTP debug/logger options remain disabled. Short values are fully masked instead of exposing the entire value as a four-character suffix. Email/webhook delivery logs retain their existing bounded projections and sanitized failures.

## Migration and key rotation

Local maintenance commands, run from the repository root:

```sh
node scripts/migrate-credentials.mjs --db /absolute/path/printine.sqlite
node scripts/migrate-credentials.mjs --db /absolute/path/printine.sqlite --apply
```

The default is a dry run. The script never accepts secret arguments and prints aggregate counts only. It does not deploy, connect to production, or initialize/seed application data. The original local key file or explicitly supplied deployment secrets must remain available. Pending encrypted password-recovery and password-change emails participate in this verified migration; their raw token links are never persisted as plaintext. Turnstile database credentials participate as well; older backups without the additive Turnstile table remain migratable. Existing deployment environments should run the owner-only `POST /api/admin/settings/credentials/migrate` with `{ "dryRun": true }` before `{ "dryRun": false }`, using the existing admin mutation headers and a fresh `storage` reauthentication grant for each operation.

Migration decrypts every record, merges only recognized plaintext legacy JSON fields, encrypts and verifies every replacement, then checks the original values and commits one transaction. An unreadable record, conflicting plaintext copy, or concurrent change aborts the transaction. Unknown raw values are refused rather than guessed to be plaintext. Normal settings saves refuse to erase recognized legacy plaintext credentials before migration. Keep verified, access-controlled backups and all necessary old keys until recovery has been exercised.

To rotate the master key:

1. Retain the current key under its existing version in `PRINTINE_CREDENTIAL_PREVIOUS_KEYS`; configure a new random active key and a new version identifier in deployment configuration. Never reuse a version for a different key.
2. Review and deploy that configuration through the normal release process. This task does not perform that deployment.
3. Dry-run and apply verified migration. For D1 forks, also rotate every authorized store through the adapter, resolve conflicts, and repeat the audit.
4. Verify all rows decrypt with the new active key, confirm zero pending rotations, and allow outstanding encrypted OAuth state cookies to expire (ten minutes). Account for retained backups and rollback deployments before retiring any old key.

Provider credential rotation is separate from master-key rotation. Replacing the encryption key does not revoke a leaked API credential.

## Audit findings and limits — 2026-10-25

Read-only inspection of the actual local database found two configured credentials: one Printine API key and one Printine webhook secret, both already encrypted with the previous AES-GCM format. Both successfully authenticated/decrypted in memory. No known plaintext credential fields were found in local integration/email configuration. There were no configured Google, Stripe, SMTP/email API or TOTP secrets in that local database. The two records were subsequently migrated to verified versioned envelopes; a repeat dry run reported zero pending changes and zero plaintext fields.

The original code lacked credential-specific authenticated context/key versions and unified reauthentication. It could reveal an entire credential of four characters or fewer through its suffix helper, and some upstream/transport error paths could return raw exception text. These were exposure risks in code; the inspected local data does **not** establish that a credential was disclosed. The new tests cover these paths.

No matching backup/dump files were found under the repository's local `data/` directory. A comparison of the actual local credential values against accessible `/private/tmp/printine*.log` files up to 20 MiB found no matches. A follow-up comparison also checked 538 tracked source files, 201 accessible local logs, and 276 local/isolated browser assets; no full local credential values matched. The local key file was mode 600. These checks do not cover production data, Cloudflare historical logs, external logging, Git history, remote backups or another operator's exports.

Before releasing, review those external locations and their retention/access settings. Rotate provider credentials if plaintext values, complete short hints, raw request/exception dumps or unauthorized access are found. If the master key was exposed alongside encrypted records, rotate the master key **and** the affected provider credentials; handle backups as potentially exposed until their retention expires. Do not delete original credentials or recovery keys before migration and recovery verification.

## Validation

`tests/credential-storage.test.mjs` covers authenticated encryption/decryption, random IVs, context tampering, retained keys/rotation, verified legacy/plaintext migration, rollback/concurrency, managed binding isolation, safe masking, replacement/removal, SMTP destination binding, roles/origin/session/scope checks, TOTP step-up, replay/expiry, and D1 tenant/version controls. Existing Printine, Stripe, Google OAuth, notifications, checkout, wallet and payment-security tests remain part of the complete regression suite.

### Results for this implementation

- Complete regression: **671/671 passed** (`node --test --test-timeout=20000 tests/*.test.mjs`). This includes 14 new credential security tests.
- TypeScript: passed, including the isolated production build type check.
- Scoped ESLint: zero errors; one existing anonymous-default-export warning in the Worker entrypoint.
- Cloudflare/OpenNext build: passed in an isolated checkout without local environment files. Wrangler Worker bundling: passed with `deploy --dry-run`; no upload or deployment was performed.
- `git diff --check`: passed.
- Browser: blank saved-secret inputs, configured state, centered password verification modal, cancellation without saving, and the migrated Printine connection were checked. No credentials were entered or replaced in the browser.
- Local migration: two existing encrypted records converted, zero plaintext fields detected, and a repeat dry run reported zero changes. Production data was not accessed or migrated.

### Files changed for credential hardening

The checkout also contains prior admin, pricing, dashboard and email-template work. The following files were added or changed specifically for credential hardening, compared with the captured starting working tree:

- `app/(admin)/admin/(protected)/layout.tsx`
- `app/admin-globals.css`
- `app/api/admin/printine/connection/route.ts`
- `app/api/admin/printine/fulfillment/route.ts`
- `app/api/admin/printine/webhooks/route.ts`
- `app/api/admin/settings/credentials/migrate/route.ts`
- `app/api/admin/settings/credentials/reauth/route.ts`
- `app/api/admin/settings/email/route.ts`
- `app/api/admin/settings/google/route.ts`
- `app/api/admin/settings/security/route.ts`
- `app/api/admin/settings/stripe/route.ts`
- `app/api/store/account/google/start/route.ts`
- `cloudflare/worker.mjs`
- `components/admin/CredentialField.tsx`
- `components/admin/CredentialReauthDialog.module.css`
- `components/admin/CredentialReauthDialog.tsx`
- `components/admin/EmailNotifications.tsx`
- `components/admin/GoogleSignInSettings.tsx`
- `components/admin/PrintineConnection.tsx`
- `components/admin/PrintineWebhooks.tsx`
- `components/admin/StripeSettings.tsx`
- `db/schema.sql`
- `docs/SECURE_CREDENTIAL_STORAGE.md`
- `lib/admin/auth-client.ts`
- `lib/email-notifications.ts`
- `lib/server/admin-route.ts`
- `lib/server/bounded-json.ts`
- `lib/server/credential-bindings.ts`
- `lib/server/credential-crypto.ts`
- `lib/server/credential-migration.ts`
- `lib/server/credential-reauth.ts`
- `lib/server/d1-credential-store.ts`
- `lib/server/db.ts`
- `lib/server/email-settings.ts`
- `lib/server/google-auth.ts`
- `lib/server/integrations.ts`
- `lib/server/payment-security.ts`
- `lib/server/printine-fulfillment.ts`
- `lib/server/printine.ts`
- `lib/server/stripe.ts`
- `lib/server/webhook-logs.ts`
- `lib/webhook-logs.ts`
- `scripts/migrate-credentials.mjs`
- `tests/checkout-worker-alarm.test.mjs`
- `tests/credential-storage.test.mjs`
- `tests/dashboard-financials.test.mjs`
- `tests/email-notifications.test.mjs`
- `tests/email-templates.test.mjs`
- `tests/google-sign-in.test.mjs`
- `tests/helpers/credential-grants.mjs`
- `tests/helpers/payment-security.mjs`
- `tests/helpers/phase3-fixture.mjs`
- `tests/payment-security.test.mjs`
- `tests/printine-connection.test.mjs`
- `tests/stripe-payments.test.mjs`
