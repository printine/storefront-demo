# Compatible specification design reuse — 2026-10-10

- Canonical URL: https://demo.printine.dev
- Worker: `printine-storefront-demo`.
- Application source: `6e24d4aa32c82eec14c23484edd311f9f412f883`.
- Active Cloudflare version: `aec97dec-e329-4547-b9ac-59bf37334880`, at **100%**, deployed at 04:15 UTC.

## Changes

Full Custom products automatically reuse an owned saved design when another specification has the same immutable model version and print geometry. Each specification receives an independent draft with its own store and Printine variant IDs. Existing target designs take priority; original cart lines and frozen orders keep their original specification and revision. See [compatibility and ownership rules](../customization-reuse.md).

## Source synchronization and build

- Fetched and pulled `origin/main` immediately before deployment: already up to date, with no conflict or merge required. The working tree was clean and HEAD matched the remote application commit above.
- Built an isolated archive of that exact commit to preserve the running local development build. Typecheck, focused ESLint, whitespace checks and the OpenNext Cloudflare production build passed.
- Customization gallery, Cloudflare database and order idempotency tests: **17 passed**, zero failed.
- The database binding, class, stable object name and production Gateway configuration were retained. No schema migration was needed.

## Verification

- Actual local browser verification reused a saved size-35 shoe design for size 36, displayed all seven preview angles, and added the size-36 draft to the bag without changing the existing size-35 item. The added test cart line was removed; no checkout or fulfillment order was created.
- Read-only local database checks confirmed identical artwork and primary preview bytes, a separate target draft and the correct size-36 Printine variant mapping.
- Cloudflare deployment listing confirmed the release version at 100%.
- Canonical HTTPS checks returned 200 for homepage, the running-shoe product, admin login, robots and sitemap. Anonymous admin summary returned 401; an anonymous customization preview request returned no private preview. Admin login retained `noindex, nofollow`.
- Live browser verification confirmed the running-shoe page loads and switches from 35 to 36. No console errors were observed on that live page. This browser session had no saved running-shoe design, so the complete reuse flow was verified locally rather than claimed as a live end-to-end test.
- GitHub visibility remains **PRIVATE**.

## Limits observed

The existing designer SDK logged a resize error while generating missing preview angles for the local source design. All seven angles completed and the reuse/cart checks passed; this release does not fix that SDK lifecycle issue. Older drafts without a print-area snapshot cannot be silently reused, and designs with a different model version or print geometry require separate customization.

These checks validate this release's scope, not every commerce workflow or search-engine indexing.
