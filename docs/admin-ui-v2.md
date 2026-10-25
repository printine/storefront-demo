# Admin UI/UX V2

Implemented on 2026-10-25 in the existing Next.js App Router admin. Navigation density and grouped settings follow the local HIOBuy Forwarding reference at `hiobuy.com/demo/package-consolidate-demo`.

## Result

- White 224 px sidebar / 64 px collapsed sidebar, compact navigation and tables, persistent footer wallet link, responsive drawer with Escape dismissal.
- Operational dashboard with four compact metrics, six recent orders and complete fulfillment status breakdown; promotional hero removed. Cancelled orders are excluded from Needs Fulfillment. Expired payments retain their label.
- Dedicated `/admin/wallet` with available/reserved/total balances, refresh timestamps, English transaction projection, UTC date/type filters and 15-row display pagination.
- `/admin/settings/printine` is Printine API Connection only: status, environment, identifiers, masked key, scopes, verify/replace/disconnect. Keys remain encrypted server-side; verification failures cannot echo submitted secrets.
- All seven settings destinations remain in compact groups. Return links sit above the title on the left; save, publish and key-submission actions align on the right on desktop and mobile. Read-only webhook pages also retain a return link. Editor colors, Google sign-in, Stripe, shipping, webhooks and webhook logs retain their existing handlers and permissions.
- Wallet loading, unavailable and disconnected states use structured cards with retry/connection actions. The sidebar footer omits the redundant workspace description and keeps the wallet and sign-out actions.

## Existing contract boundaries

The current fulfillment API supports Sandbox (`development`) wallets only. Production connections display an unavailable state and never query a Sandbox account. No direct top-up or subscription billing workflow was introduced.

Upstream transactions support `page` with a fixed size of 30, without date/type filters or a total. The wallet initially loads up to 11 source pages, then offers Load older history. Filters and display pagination cover the accumulated history; loading, incomplete coverage, retry and empty states are explicit. English descriptions derive from transaction type and a validated order reference. Original ledger descriptions, amounts and records are not modified. Connection identity checks and cancelled stale requests prevent merging data after an App, workspace or environment change.

No database schema, product template upgrade, order fulfillment mutation, checkout or storefront business logic was replaced.

## Changed files

Presentation and navigation:

- `app/admin-globals.css`
- `components/admin/AdminShell.tsx`
- `app/(admin)/admin/(protected)/dashboard/page.tsx`
- `app/(admin)/admin/(protected)/settings/page.tsx`
- `app/(admin)/admin/(protected)/settings/printine/page.tsx`
- `components/admin/PrintineConnection.tsx`
- `app/(admin)/admin/(protected)/wallet/page.tsx` (new)
- `components/admin/PrintineAccount.tsx`
- `components/admin/EditorColorSettings.tsx`
- `components/admin/GoogleSignInSettings.tsx`
- `components/admin/StripeSettings.tsx`
- `components/admin/ShippingSettings.tsx`
- `components/admin/PrintineWebhooks.tsx`

Existing API adapters and safe presentation:

- `lib/printine-wallet.ts` (new)
- `lib/server/printine-fulfillment.ts`
- `app/api/admin/printine/fulfillment/route.ts`
- `lib/server/printine.ts`
- `app/api/admin/printine/connection/route.ts`

Verification and documentation:

- `tests/admin-ui-v2.test.mjs` (new)
- `tests/printine-connection.test.mjs` (new)
- `tests/printine-wallet.test.mjs` (new)
- `docs/admin-ui-v2.md` (new)

## Validation

- Baseline: 529 tests passed.
- Final `node --test tests/*.test.mjs`: 553 passed, 0 failed, 0 skipped. Includes existing model/template upgrade, source reconnection, catalog, orders, checkout, Stripe, Google sign-in, editor colors and demo privacy suites.
- `pnpm exec tsc --noEmit --incremental false`: passed.
- `pnpm build`: passed.
- ESLint on every modified TypeScript/TSX and test file: passed.
- Full `pnpm lint`: unchanged baseline of 12 existing ref/purity errors in `components/admin/PrintineOrderChanges.tsx` and one existing anonymous-default-export warning in `cloudflare/worker.mjs`.
- `git diff --check`: passed.

Headless Chrome acceptance used the production build with an isolated temporary SQLite database and a loopback mock of the verified fulfillment contract. It exercised all seven settings routes, connect/verify/failed and successful key replacement/disconnect/reconnect, wallet refresh, 45 transactions across two upstream pages, English-only transaction display, date/type filtering, pagination and reset, Production isolation, persisted sidebar collapse, 390 px mobile layouts and navigation, existing commerce/content/storefront routes, and public-demo privacy. No browser JavaScript errors were observed. This is local fixture acceptance; it is not a production account or payment validation.

The validation above records the local implementation stage before GitHub publication and production activation. The release is verified separately using the remote Git revision, Cloudflare deployment Version ID, and canonical production pages. This UI update does not introduce production financial-record mutations.
