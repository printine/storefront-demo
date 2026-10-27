# Local data and authentication

This document describes the **implemented** admin and customer account system. Categories and collections are also persisted; see [catalog-management.md](catalog-management.md). Product definitions, variant prices, and Manual product test checkout orders are persisted in SQLite; see [product-data-model.md](product-data-model.md). Payment and Printine fulfillment are not yet connected.

## Requirements and first run

Use Node.js **24.15 or newer** and pnpm 10 for local development. Local data uses Node's built-in `node:sqlite` API. The Cloudflare deployment uses a SQLite-backed Durable Object through a separate adapter; see [Cloudflare deployment](cloudflare-deployment.md).

```bash
pnpm install
pnpm admin:init
pnpm dev
```

The first command to `admin:init` creates an active owner. It prints a cryptographically generated temporary password **once** to the terminal. Default email: `owner@canvas.local`. To customize before initialization:

```bash
PRINTINE_ADMIN_EMAIL=you@example.com PRINTINE_ADMIN_NAME="Your Name" pnpm admin:init
```

Sign in at `/admin/login` and change the password under `/admin/profile`. The page verifies the current password, writes the new hash, revokes **all** sessions for that user, and returns to sign-in.

The SQLite file defaults to `data/printine.sqlite` relative to the project root and is ignored by Git. Set `PRINTINE_DB_PATH` to an absolute path or a path relative to the project root to move it. Keep the database directory outside public web roots; back it up as private customer data. WAL mode is enabled. The schema is in [`db/schema.sql`](../db/schema.sql) and is created automatically on first database access. Existing tables are preserved; schema changes after this version will need a migration procedure.

## Accounts and permissions

An optional public read-only visitor mode is separate from these staff accounts. It is disabled by default and shows current store data with server-side privacy projections. See [Public read-only admin demo](admin-readonly-demo.md) for its opt-in configuration and access boundaries.

| Role | Customer list/detail | Edit customers | Manage admin users | Own profile and password |
| --- | --- | --- | --- | --- |
| Owner | Yes | Yes | Yes | Yes |
| Admin | Yes | Yes | No | Yes |
| Staff | Yes | No | No | Yes |

Owners create other admin users with an initial password of 12–128 characters and share it privately. The Users page lets owners change a user's name, role, status, and password. Disabling a user or resetting their password revokes their sessions. The last active owner cannot be disabled or demoted. Admin user registration is never public.

Storefront users register at `/account`. Their name, email, phone and login metadata appear under `/admin/customers`. Owners and admins may edit the customer profile or disable an account. Disabling it revokes its sessions. Customer sign-in uses the same stored account after a server restart. Registration currently does not verify email ownership; use an email verification service before accepting production registrations.

Customers who are signed in can update their profile and change their password under `/account` → **Account settings**. The password form requires the current password and a different new password of 12–128 characters. A successful change replaces the stored hash, revokes all customer sessions, clears the current cookie, and returns the customer to sign-in. Passwords are never returned by the API.

Signed-in customers can manage shipping addresses under `/account` → **Addresses**. Addresses belong to the authenticated customer in `customer_addresses`. The first address becomes the default; a customer can mark another as default, and deleting the default promotes another saved address. The account can store up to 20 addresses. New and edited addresses store an ISO two-letter country code. Older country names remain readable and are normalized when selected at checkout or edited; unrecognized names require the customer to reselect a country. Checkout loads the default address and allows selecting another saved address; editing fields during checkout affects only that demo order. The address book does not use browser local storage. Older browser-only addresses are deliberately not auto-imported because they were not linked to a verified account.

Orders placed while signed in record the customer's stable account ID. Account order history and admin order management read the same `demo_orders` rows. A guest order remains accessible through its confirmation link and can be saved to an account only with its number, guest access token, and matching checkout email. A shared email alone never reveals another order. Payment and fulfillment statuses remain test-only: no charge is collected and no order is sent to Printine.

Full Custom design drafts and uploaded images are stored locally in `customization_drafts` and `customization_images`. A signed-in customer's records are keyed by their account ID. A guest gets a separate random `HttpOnly` cookie, and only its SHA-256 hash is stored. A guest draft is therefore available only in that browser for up to 30 days; signing in does not currently merge an earlier guest draft into the account. Images are limited to JPEG/PNG/WebP, 10 MB each, 100 files and 50 MB per owner. Image reads require the same owner cookie or account session. Guest images older than 31 days are pruned on upload. These private local URLs are not production artwork URLs for Printine.

Signed-in admins can correct an order's shipping address from its detail page. The correction updates only that order, records `address_updated_at`, and appears in the customer's order detail. It does not update the saved address book or reprice the order's shipping charge.

## Password recovery

An owner can reset another admin user's password in **Admin → Users**. To recover the only owner account, run on the server:

```bash
pnpm admin:init -- --reset-password
```

This replaces the first active owner's password with a random temporary one, prints it once, and revokes that owner's sessions. It does not email anyone. A signed-in customer can change their own password from Account settings. Customer **forgotten-password email recovery** is not yet implemented; the `/forgot-password` page says so. Do not tell users that a reset email was sent.

## Google sign-in

Customers can sign in or create an account with Google once an owner or admin configures it in **Admin → Settings → Google sign-in**. Create a *Web application* OAuth client in Google Cloud Console and add the redirect URI shown on that page (`<STORE_PUBLIC_ORIGIN>/api/store/account/google/callback`). Local development and each deployed origin need their own entry, and the browser must use the same host as `STORE_PUBLIC_ORIGIN` so the sign-in state cookie is returned.

The client secret is stored in `integration_settings` as an AES-256-GCM envelope using `PRINTINE_CREDENTIAL_ENCRYPTION_KEY`, the same key that protects the Printine App key. On Cloudflare that key is a Worker secret, so the database holds only ciphertext. The admin page shows only the last four characters.

The flow is the OAuth 2.0 authorization code flow with PKCE (S256), a random `state`, and an OIDC `nonce`, held for ten minutes in an encrypted `HttpOnly` cookie scoped to the Google routes. The ID token is received directly from Google's token endpoint over TLS; its issuer, audience, expiry, and nonce are checked, and only `email_verified` Google accounts are accepted. Identities are stored in `customer_identities` by Google subject, so a later email change does not break the link. `returnTo` accepts only same-site relative paths.

When a verified Google email matches an existing account, the two are linked automatically. Store registration never verifies email ownership, so on that first link any existing password is removed and every session for the account is revoked. This blocks an attacker who pre-registered someone else's address from keeping access. The customer is told this and can set a new password under **Profile & security** without entering a current one. Google-created accounts start without a password.

## Sessions and API

Native App clients can use the separate access/refresh-token endpoints while browsers retain Cookie authentication. See [App token authentication](app-auth.md) for request examples, rotation/reuse rules, revocation and client storage requirements.

Passwords use salted `scrypt` hashes; plaintext passwords are not stored. Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `NODE_ENV=production`. The database stores SHA-256 hashes of random session tokens. Admin sessions last one day, or 30 days when “Remember me” is selected. Customer sessions last 30 days. Admin and customer sign-in lock out an email for 15 minutes after five failed attempts. Mutating account routes require the `x-printine-request: 1` header and reject a mismatched `Origin` when that header is present. Serve production traffic over HTTPS and keep the SQLite file private.

Implemented routes (JSON):

| Routes | Access |
| --- | --- |
| `POST /api/admin/auth/login`, `POST /api/admin/auth/logout`, `GET /api/admin/me` | Admin sign-in/session |
| `GET/PATCH /api/admin/profile`, `POST /api/admin/profile/password` | Current admin user |
| `GET/POST /api/admin/users`, `PATCH /api/admin/users/:id`, `POST /api/admin/users/:id/password` | Owner |
| `GET /api/admin/customers`, `GET /api/admin/customers/:id` | Signed-in admin |
| `PATCH /api/admin/orders/:id` | Signed-in admin; order shipping address correction |
| `PATCH /api/admin/customers/:id` | Owner or admin |
| `GET/POST /api/admin/categories`, `PATCH/DELETE /api/admin/categories/:id` | Signed-in admin reads; owner or admin mutates |
| `GET/POST /api/admin/collections`, `PATCH/DELETE /api/admin/collections/:id` | Signed-in admin reads; owner or admin mutates |
| `GET /api/store/catalog` | Public, active catalog groups only |
| `POST /api/admin/catalog-products/search`, `POST /api/admin/catalog-images` | Signed-in admin search; owner or admin image upload |
| `GET /api/store/catalog-images/:id` | Public catalog image |
| `POST /api/store/account/register`, `POST /api/store/account/login`, `POST /api/store/account/logout` | Storefront account |
| `GET/PATCH /api/store/account/me` | Signed-in customer |
| `POST /api/store/account/password` | Signed-in customer; current password required unless the account has none yet |
| `GET /api/store/account/providers` | Public; whether Google sign-in is enabled |
| `GET /api/store/account/google/start`, `GET /api/store/account/google/callback` | Public browser redirects for Google sign-in |
| `GET/PUT /api/admin/settings/google` | Signed-in admin reads; owner or admin saves |
| `GET/PUT /api/admin/settings/stripe` | Signed-in admin reads; owner or admin saves test-mode keys |
| `GET /api/store/checkout/config` | Public; whether checkout collects a Stripe test payment |
| `POST /api/store/checkout/stripe/confirm` | Public; settles a Stripe Checkout Session read from Stripe by ID |
| `POST /api/store/checkout/stripe/cancel` | Linked customer session or matching guest access token; expires the open session |
| `POST /api/stripe/webhook` | Stripe only; requires a valid `Stripe-Signature` |
| `GET/POST /api/store/account/addresses` | Signed-in customer address list/create |
| `PATCH/DELETE /api/store/account/addresses/:id` | Signed-in customer, owns the address |
| `GET/POST /api/store/account/orders` | Signed-in customer order list and token-verified guest order linking |
| `GET /api/store/orders/:orderNo` | Linked customer session or matching guest access token |
| `GET/PUT /api/admin/shipping` | Signed-in admin reads; owner or admin publishes configuration |
| `GET /api/store/shipping/destinations` | Public, enabled countries only |
| `POST /api/store/shipping/quotes`, `POST /api/store/shipping/validate` | Public demo checkout; server-calculated quote and revalidation |
| `POST /api/store/customizations`, `PUT /api/store/customizations/:id` | Customer or guest cookie; create/resume and save own Full Custom draft |
| `GET/POST /api/store/customization-images`, `GET /api/store/customization-images/:id` | Customer or guest cookie; private image library |
| `GET /api/store/customization-model-assets/:productId/:assetId/:filename` | Published Full Custom Model and active variant only; server-proxied published asset |

`GET /api/admin/customers` returns the newest 200 rows; optional `q` searches name, email and phone. The UI currently filters the loaded rows. Add server pagination before using a large customer dataset. API errors return `{ "error": "..." }` with an HTTP error status. Mutation requests send JSON and the custom header.

## Deployment boundary

The current database is suitable for local development or a **single Node deployment with persistent disk**. The database is local to one server; do not deploy multiple independent replicas against separate files. `next start` requires write permission to the database path and its directory. Back up SQLite consistently (for example, the SQLite backup API or a filesystem snapshot that includes WAL state).

Cloudflare Workers deployment is implemented with OpenNext and a SQLite-backed Durable Object. It uses an independent database and preserves atomic writes and private file ownership checks. Local databases are not uploaded during deployment. `admin:init` operates only on Node SQLite; cloud installations use the one-time bootstrap described in [Cloudflare deployment](cloudflare-deployment.md). D1 and R2 are not used by this deployment.
