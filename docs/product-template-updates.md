# Product template update notices

Full Custom Model products show cached version badges in the product list and a notice immediately below the editor header. The list can filter available updates, failed checks and unchecked templates. Designer works and manual products are not silently converted or upgraded.

## Checking versions

`GET /api/admin/products` includes `modelUpdates`; `GET /api/admin/products/model-updates?productId=…` reads the same local status. Both are database-only. Opening a writable admin list/detail asynchronously checks missing or stale statuses after the product UI renders. There is no new polling, update-status query or upstream dependency in storefront, cart or checkout code.

`POST /api/admin/products/model-updates` with `action:check` accepts 1–100 product IDs. The server deduplicates Model/App/environment bindings, coalesces concurrent checks, and uses at most four concurrent jobs per database. Ordinary successful checks are reused for 15 minutes; manual checks have a 15-second cooldown and failed automatic checks back off for one minute. Each batch has a 25-second scheduling budget. Permission, rate-limit and service errors pause remaining requests; unchecked products can be checked again. Only published version metadata is read during a check, not complete manifests or designs. Cached metadata is advisory and never authorizes purchases or upgrades.

Statuses persist in the additive `admin_model_update_checks` table, scoped to the exact Model/App/environment. Last successful version/time survives a check failure, alongside its error. A connection change does not reuse another App's status. Current list edits and search remain usable during a background check.

## Reviewed upgrades

`action:review` accepts up to 100 IDs and returns the current/latest versions, printable-geometry changes, added variants and blocking mapping changes. This reads immutable manifests but does not change product bindings. The modal includes only compatible newer templates by default. The owner/admin can deselect items, cancel, or confirm the selected set.

`action:confirm` submits the reviewed product/source/version/fingerprint tuples. Each upgrade rechecks the actual latest publication and existing binding through the original `upgradeModelVersion` implementation. A changed publication, connection, source or variant mapping cannot apply a stale review. Products commit independently; partial failures are reported and can be reviewed again. Retrying a completed target skips it without duplicating variants. Source replacement is a separate destructive action and is not used here.

Merchant content, SKU identities, retail prices, media preferences and existing variant rows are retained. Newly added variants are unpriced drafts. Saved designs, carts and frozen orders keep their original Model version and artwork; new designs use the upgraded template. Unsaved editor changes disable the single-product upgrade action. Automatic reference/preset initialization is not treated as a merchant edit.

All writes require an owner/admin session and the existing CSRF marker/origin checks; the read-only demo cannot check, review or upgrade. Public anonymous demo access remains disabled unless separately enabled by its owner.

This release adds an idempotent table through the existing schema initialization; it does not replace the Durable Object identity, change credentials, schedule platform automations, enable the public demo, or upgrade existing real product bindings during deployment.

## Validation

Run the existing Node test suite plus `pnpm typecheck` and changed-file ESLint. `node scripts/preview-model-updates.mjs` serves actual list/detail/dialog components and API handlers against synthetic in-memory products, Model publications and historical rows at `http://localhost:18881/admin/products`. It does not read `.dev.vars`, use real credentials, call external services or mutate a production database. The Verify preserved data control proves that cancellation/review is read-only and confirmed upgrades keep original design/order bytes and store prices.

The completed change passes 517 tests, TypeScript, changed-file ESLint and the Cloudflare OpenNext build. Browser acceptance covers list badges and filters, selected bulk review, incompatible-specification exclusion, cancel/confirm, unchanged historical design/order rows, unpriced new variants, single-product unsaved-edit protection, and a 390px dialog with no horizontal overflow.
