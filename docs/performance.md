# Storefront performance

The homepage and shop read published products directly from SQLite. No Printine request runs in their listing render path. Shop and product routes have loading boundaries so navigation can display progress while the next page or its client code loads. These are dynamic pages; customer sessions and HTML are not stored in a public CDN cache.

Shop filters and sorting operate on the catalog already loaded in the browser. Native history updates preserve shareable URLs, direct visits, and Back/Forward navigation without fetching another server-component payload. Filter links retain normal modified-click behavior and disable prefetching of filter combinations.

`publishedStorefrontProducts()` reads merchant titles, prices, publication status, media preferences and assignments locally. Connected products must match the current local App/environment; disconnecting, switching Apps and locally unpublishing apply immediately. Cards are a view of the merchant's local publication, not a promise of current remote availability: a remote withdrawal remains listed until the merchant updates/unpublishes it. Product details, media, customization and checkout retain their live upstream checks and reject withdrawn sources. No cached listing result can authorize a purchase.

The original 15-second display cache has been removed. It only reduced repeated checks briefly; a cold or expired cache still made the entire list wait for the slowest upstream product. Listing data already belongs to the store, so this dependency did not belong in the render path.

Shop loading states reuse the actual shop heading and show filter controls plus card placeholders. Product loading reserves the gallery, thumbnails, title, price, options and action area. Both use visible shimmer and respect reduced-motion preferences. The shop's inner client-component Suspense fallback uses the same full skeleton as its route fallback; legacy product routes also have a loading boundary. A pending source image keeps its own skeleton until image load/error. Footer, account, cart and tracking links avoid speculative prefetch requests.

Source JSON reads are deduplicated within one server-rendered request or media route. A cover's availability and gallery use the same source read, and selecting its image no longer loads the gallery a second time. The next HTTP request performs fresh checks. Media continues to use private, non-cacheable responses and the existing App, version, known-ID, visibility, MIME and Range rules.

Product lookups query the ID/slug directly. Related variants, images, assignments and preferences are loaded for the selected products in bounded batches rather than hydrating the entire store for each product image. Opening the Full Custom editor validates only its selected product.

## Verification

```sh
pnpm typecheck
node --test tests/*.test.mjs
pnpm build:cloudflare
```

Use a production build for browser timing. Verify an HTML-only home/shop request makes zero Gateway calls, including when the Gateway is unavailable. Measure page HTML, first paint, product media, and a filter change separately: source image requests still need the remote media service. Check that filter changes issue no new shop `_rsc` requests, Back/Forward restores results, direct query URLs work, and both a cold product navigation and a delayed client chunk display the skeleton. Check that images resolve their placeholders and a 390px viewport has no horizontal overflow. Keep production network timing distinct from local synthetic results.

Before this change, measurements on `demo.printine.dev` showed home TTFB of 6.0–8.5 seconds, shop TTFB of 5.2–5.8 seconds, a sort change of 6.0 seconds, and individual cover responses of roughly 5–15 seconds. These are observations from one network location, not global percentiles. The client scripts were substantially smaller than the server and media waiting time; enabling a global public HTML cache or bypassing upstream authorization would not address the same problem safely.

The single Durable Object remains the SQLite owner. Cold upstream reads and media transfers still depend on the Printine services and network; larger stores may eventually need a separate media service and a more distributed read architecture.

## 2026-10-19 live verification

Initial verified performance release: `a4f36d83-dfa2-4a6c-be47-327c969a887c` at 100% on the canonical domain. This preview preserved the previously deployed admin filters and cover route before the combined source release. The measurements below are from that preview. No database migration, catalog mutation or checkout submission was performed.

| Measurement | Before | After |
| --- | ---: | ---: |
| Homepage LCP | 9,012 ms | 3,336 ms |
| Shop LCP | 12,744 ms | 4,456 ms |
| Sort by ascending price | 5,958 ms | 43 ms |
| Shop cover request median | 8,446 ms | 4,092 ms |

These are individual browser runs from the first performance preview, not field-data percentiles or measurements of the subsequent local-catalog implementation. That shop run followed a home visit and could benefit from the former brief availability cache.

All 13 source covers loaded across 15 published products. Sorting and type filters issued no shop RSC requests; newly visible product links can still prefetch their loading boundaries. Back navigation and a direct filtered URL restored results. The live 390px viewport had no page overflow, and the mobile menu opened/closed correctly. A separate product-detail visit loaded all eight gallery views. Cart, checkout and shipping destinations returned 200; anonymous admin summary and cover requests returned 401. There were no browser exceptions or failed application/chunk responses during the smoke run.

Validation: 284 tests, TypeScript, changed-file ESLint, `git diff --check`, and the Cloudflare production build passed. Full-project ESLint retains the same pre-existing 12 errors and one warning as the pre-change baseline. Generated `.open-next` and `.wrangler` files are now excluded from linting, preventing the built Worker bundle from exhausting ESLint's heap.
