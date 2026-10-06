# Product media gallery

Printine product detail supplies an ordered `media[]` in addition to the legacy cover. Model media combines the personalized cover, complete blank angles, extra images and videos. Designer Product media contains every completed angle of its approved design. The storefront does not substitute blank model angles for designed outputs.

The product editor merges Printine media with merchant uploads. Merchants can choose an image cover, move media earlier/later, hide source items and restore them. Preferences use stable `source:<mediaId>` / `upload:<imageId>` keys in `store_product_media_preferences`; source refreshes preserve them and append newly available media. Existing `sourceImageHidden` keeps its legacy all-source-hidden meaning. Uploads remain independent of source refreshes.

`/api/admin/products/:id/media` reads the App/environment/pinned-version-scoped source gallery. Admin and public `/api/{admin|store}/product-media/:id/:mediaId` proxy bytes from the known Gateway endpoint, never an arbitrary metadata URL. Admin requires a session; public requires a currently available published product and rechecks hidden items. App keys remain server-side. MP4/WebM Range requests and 206/416 headers are preserved; MIME is validated and responses use private/no-store.

Gallery generation and Mockup migration `0032_product_media.sql` must be released first. Existing published models retain their old gallery until their details are saved and updated in Mockup Studio; old detail APIs without `media` retain single-cover compatibility. The store SQLite schema initializes the preferences table without replacing existing products. Saved customer designs currently expose one generated preview: only that designed image is shown, not blank other angles. Multi-angle customer customization output remains a separate renderer workflow.

Validation: `node --test tests/product-media.test.mjs tests/storefront-products.test.mjs tests/product-app-reconnection.test.mjs`, `pnpm typecheck`, and the standard production build. Tests use isolated SQLite and synthetic upstreams, not real catalog credentials or production mutations.
