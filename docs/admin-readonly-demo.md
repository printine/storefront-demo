# Public read-only admin demo

The optional entry at `/admin/login` lets visitors browse the **current store**, with server-side privacy projections. It does not use or disclose a staff password. Real owner, admin and staff sign-in continues to work independently.

## Enable explicitly

The feature is off by default, including in forks. Set these server-side environment variables to enable it:

```dotenv
PRINTINE_ADMIN_DEMO_ENABLED=true
PRINTINE_ADMIN_DEMO_SECRET=<a random secret of at least 32 bytes>
```

When the dedicated demo secret is absent, the existing `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` is used for a purpose-separated HMAC signature. A missing/short secret leaves demo access disabled. Do not commit secrets or enable public access on an installation without reviewing its catalog/content.

On Cloudflare, configure the flag and secret on the intended Worker only. Keeping the opt-in flag as a Worker secret preserves it across redeployments without enabling public demos in the checked-in deployment configuration. The flag is not confidential; using a secret binding here is an operational choice. Set its value to `true` to enable or `false` to disable. Do not change the database binding or Durable Object name.

Demo tokens expire after one hour, are HttpOnly cookies, and cannot resolve to an `admin_users` record. They do not create database sessions. Logout clears the browser cookie; a previously copied token remains valid until expiry. Disabling the flag or rotating the dedicated demo secret invalidates every demo token immediately. Do not rotate the credential encryption key to revoke demo access.

## What visitors can see

| Area | Public demo behavior |
| --- | --- |
| Products, categories and collections | Current catalog, prices, specifications and product images; editing disabled |
| Dashboard and orders | Current counts, dates, totals and statuses; synthetic order numbers and customer aliases |
| Customer list/detail | Stable aliases and `example.invalid` email addresses; phone, street address and location hidden |
| Order details | Product/quantity/price and fulfillment status; personal previews, customization text, private notes, tags, comments, tracking and change payloads omitted |
| Integration settings | Enabled/configured status and public callback endpoints; credentials, credential hints and account identifiers hidden |
| Printine account, webhooks, Users and Files | Private data unavailable; no account-balance query, delivery-log cleanup or synchronization |
| Content and shipping settings | Current merchant content and shipping configuration, read-only |

Catalog/content browsing intentionally includes draft products and merchant-authored pages/menu content. They must be appropriate for public demonstration. Country-level order destinations remain visible; precise addresses do not. Original opaque IDs are retained for internal admin navigation but never act as storefront guest access tokens. Preview images from individual customer orders are denied, even when requested directly.

## Enforcement

`admin-route.ts` wraps all admin data handlers. For a demo cookie it rejects business writes with HTTP 403 and `ADMIN_DEMO_READ_ONLY`, before reading the body or invoking the handler. Only reviewed reads are allowed. The existing bounded local `POST /api/admin/catalog-products/search` is explicitly allowed as a query; it cannot modify products.

Unknown/private reads fail closed. A demo identity is accepted by `adminFromRequest` only inside the wrapper's approved read context. A new unwrapped API therefore cannot accidentally accept the demo token just because it checks whether an admin is signed in. Adding a new demo-readable endpoint requires reviewing its payload, side effects and authorization, then extending the allowlist.

Customer and integration API responses are projected before serialization and use `private, no-store`. Dashboard, order list and order detail also project data **before** rendering HTML/RSC or passing props to client components. Masking text in the browser alone is not sufficient. Order detail skips Printine reconciliation and private history reads for demo visitors.

The client shows an explicit read-only notice, disables edit controls/exports/bulk selection, and prevents outgoing business writes. Those controls are convenience measures; the server remains authoritative. Entering demo mode performs a full navigation to discard cached data from an earlier real admin session.

## Validation

```sh
node --test tests/admin-readonly-demo.test.mjs tests/admin-shell-summary.test.mjs tests/printine-payment-ui.test.mjs
pnpm typecheck
```

The demo tests check signature/expiry/disable behavior, every exported admin write handler, unchanged SQLite state after rejected writes, private/unknown read rejection, safe catalog search, customer/configuration projections and server-rendered order privacy. They also enforce that new admin data handlers use the central wrapper. Sign-in, demo entry and logout are the explicitly reviewed session endpoints.
