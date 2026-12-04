# Native App token authentication

Implemented in the Web backend for the Flutter App. Browser sign-in continues to use the existing HttpOnly cookie. Tokens are opaque random credentials, not JWTs, and use the same customer accounts, password checks, email lockout, ownership rules, and database as the browser.

This is a first-party account API, not an OAuth authorization server. No new package, signing secret, or external identity service is required. Serve production traffic over HTTPS. Implementing these routes locally does not deploy them or switch the Flutter App to token authentication.

## Request conventions

All three endpoints are `POST` under `/api/store/auth` and require:

```http
Content-Type: application/json
x-printine-request: 1
```

Native clients can omit `Origin`. If present, it must match the request origin, as with existing mutations. Bodies are limited to 4 KiB. Responses, including errors, use `Cache-Control: no-store` and `Pragma: no-cache`. These endpoints never set a browser session cookie. Never put either token into a URL, logs, analytics, or ordinary preferences.

## Sign in

`POST /api/store/auth/token`

```json
{"email":"buyer@example.com","password":"<entered password>"}
```

A successful response is HTTP 200:

```json
{
  "tokenType": "Bearer",
  "accessToken": "pat_<opaque random credential>",
  "expiresIn": 900,
  "refreshToken": "prt_<opaque random credential>",
  "refreshExpiresIn": 2592000,
  "customer": {
    "id": "<customer id>",
    "firstName": "<first name>",
    "lastName": "<last name>",
    "email": "<email>",
    "phone": "<phone>",
    "location": "<location>",
    "status": "active",
    "createdAt": 0,
    "lastLoginAt": 0
  }
}
```

The access token lasts **15 minutes**, capped by the remaining device-session lifetime. The refresh/device session expires **30 days after sign-in**. Refreshing does not extend this absolute deadline. Invalid credentials, disabled accounts, and the existing email lockout return 401 with the same generic message; browser and native sign-in share the five-failures/15-minute lockout.

## Business requests

Use the access token on existing customer APIs:

```http
Authorization: Bearer pat_<opaque credential>
```

`GET/PATCH /api/store/account/me`, addresses, cart, customer orders, order reads/previews, and customer-owned customization routes use the same centralized identity resolution. Existing mutation headers and per-customer ownership checks remain required.

When `Authorization` is present, it is authoritative. A malformed, unknown, expired, or revoked Bearer credential never falls back to the customer cookie. A valid Bearer credential wins if a browser cookie is also supplied. Cookie-session tokens and refresh tokens cannot be used as access tokens. Admin authentication continues to require its independent admin session.

The existing guest flows retain their own credentials. Requests for optional authenticated order operations that explicitly supply an invalid Bearer credential are rejected rather than silently becoming guest requests. Guest design ownership does not fall back to a guest cookie when explicit Bearer authentication fails.

## Refresh

`POST /api/store/auth/refresh`

```json
{"refreshToken":"prt_<current refresh credential>"}
```

HTTP 200 returns the same shape as sign-in, with **both tokens replaced** and the current customer profile. The consumed access token stops working immediately. Each refresh token can be used once. Consumed hashes remain until session expiry; reusing one returns 401 and revokes the entire device session, including its newest access and refresh tokens. Other device sessions are unaffected.

Consumption and issuance are one synchronous database transaction on Node SQLite and the Cloudflare Durable Object adapter. A database write failure rolls back consumption, allowing a retry when no pair was committed.

The App must serialize refresh calls into one shared in-flight operation and atomically replace the stored refresh token before retrying queued business requests. Do not independently refresh for each concurrent 401 or blindly auto-retry refresh after an ambiguous network result. A lost successful refresh response can require signing in again; there is no grace/replay window. Stop on a refresh 401 and clear local credentials.

Keep access tokens in memory and refresh tokens in the OS secure store (iOS Keychain / Android Keystore-backed storage). On restart, refresh the stored credential and validate identity via the returned profile or `/account/me`; a local flag is not authentication. Passwords are never persisted.

## Sign out

`POST /api/store/auth/revoke`

```json
{"refreshToken":"prt_<refresh credential>"}
```

Returns `{"ok":true}`. Revocation is idempotent and works after access-token expiry, including for a consumed refresh token in that same session family. The App must clear local credentials even if the network is unavailable; remote revocation can only complete when the request reaches the server.

Existing `POST /api/store/account/logout` also recognizes Bearer access tokens and revokes that native device session. It does not revoke other devices or clear a simultaneously supplied browser cookie. Browser-only logout keeps its previous cookie behavior.

A customer password change or admin disable revokes **all browser and native sessions** for that customer. Re-enabling the account does not revive earlier credentials.

## Errors and database

Errors keep the project format `{ "error": "..." }`: 400 for invalid/missing JSON fields, 403 for an invalid mutation marker or Origin, 401 for invalid credentials or refresh tokens. The refresh endpoint uses the refresh token in the body and does not need an unexpired access token.

Schema version 45 adds `customer_app_sessions` and `customer_app_tokens` using additive `CREATE TABLE IF NOT EXISTS` statements. Server initialization applies them to both Node SQLite and Durable Object storage. Existing customer/cookie records are retained. The database stores only SHA-256 token hashes; plaintext credentials are returned only at issuance. Expired native families and their token records are pruned when a new native login is issued. No existing business database was modified during local tests or builds.

## Validation

- `node --test tests/app-auth.test.mjs`: 16 tests pass, including Node SQLite and a Durable Object adapter fixture.
- TypeScript and affected-file ESLint pass.
- Next.js production build includes all three routes; OpenNext Cloudflare Worker build also passes. Temporary build databases are used.
- Full test run: 443/446 pass. The same three failures reproduce from the unchanged Git HEAD: two existing empty-BLOB/streaming storage tests on this machine, plus an integration test requiring the absent sibling `printine-fulfillment-center` project. The installed Node is 22.23.4; the project's documented runtime target is Node 24.15+.


## Editor asset proxy

The editor list/file proxy at `/api/v1/editor/*` also accepts a verified native Bearer access token. It still requires an owned published Full Custom editing draft, the current App/environment and `assets:read`. Invalid/expired Bearer credentials return 401 without falling back to cookies. Browser callers keep using cookies; Bearer requests carrying `Origin` or `Sec-Fetch-Site` and client `x-printine-*` identity headers are rejected. Neither account cookies nor native Bearer credentials are forwarded to Gateway. See [the editor asset proxy contract](pod-editor-assets-proxy.md#native-app-bearer-compatibility-2026-10-27).
