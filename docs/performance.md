# Storefront performance

The homepage streams its hero and categories before waiting for the Printine catalog. Shop and product routes have loading boundaries so navigation can display progress while the next page loads. These are dynamic pages; customer sessions and HTML are not stored in a public CDN cache.

Shop filters and sorting operate on the catalog already loaded in the browser. Native history updates preserve shareable URLs, direct visits, and Back/Forward navigation without fetching another server-component payload. Filter links retain normal modified-click behavior and disable prefetching of filter combinations.

Home and shop opt into a 15-second availability cache, scoped to the database, current connection (including encrypted credential identity), product source/version and variant mapping. Concurrent checks share one request; the cache holds at most 128 entries per database and does not retain failures. Merchant titles, prices, visibility, media preferences and assignments are read from SQLite on every page request. Local unpublishing and binding/connection changes take effect immediately. A remote source withdrawal can remain visible in a card for up to 15 seconds; product details, media, customization and checkout still check live data. Do not use this display cache for purchase authorization or saved design validation.

Source JSON reads are deduplicated within one server-rendered request or media route. A cover's availability and gallery use the same source read, and selecting its image no longer loads the gallery a second time. The next HTTP request performs fresh checks. Media continues to use private, non-cacheable responses and the existing App, version, known-ID, visibility, MIME and Range rules.

Product lookups query the ID/slug directly. Related variants, images, assignments and preferences are loaded for the selected products in bounded batches rather than hydrating the entire store for each product image. Opening the Full Custom editor validates only its selected product.

## Verification

```sh
pnpm typecheck
node --test tests/*.test.mjs
pnpm build:cloudflare
```

Use a production build for browser timing. Measure cold and warm home/shop navigation, first paint, product media, and a filter change separately. Check that filter changes issue no new `_rsc` requests, Back/Forward restores results, direct query URLs work, product images still load, and a 390px viewport has no horizontal overflow. Keep production network timing distinct from local synthetic results.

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

These are individual browser runs from the same machine/network, not field-data percentiles or a guarantee for every visitor. The shop run followed a home visit and may benefit from the brief availability cache. The cold homepage still streams its hero before the catalog completes.

All 13 source covers loaded across 15 published products. Sorting and type filters issued no shop RSC requests; newly visible product links can still prefetch their loading boundaries. Back navigation and a direct filtered URL restored results. The live 390px viewport had no page overflow, and the mobile menu opened/closed correctly. A separate product-detail visit loaded all eight gallery views. Cart, checkout and shipping destinations returned 200; anonymous admin summary and cover requests returned 401. There were no browser exceptions or failed application/chunk responses during the smoke run.

Validation: 284 tests, TypeScript, changed-file ESLint, `git diff --check`, and the Cloudflare production build passed. Full-project ESLint retains the same pre-existing 12 errors and one warning as the pre-change baseline. Generated `.open-next` and `.wrangler` files are now excluded from linting, preventing the built Worker bundle from exhausting ESLint's heap.
