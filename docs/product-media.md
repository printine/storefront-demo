# Product media gallery

Printine product detail supplies an ordered `media[]` in addition to the legacy cover. Model media combines the personalized cover, complete blank angles, extra images and videos. Designer Product media contains every completed angle of its current approved generation, as WebP images only. The storefront does not substitute blank model angles or Model videos for designed outputs.

The store preserves `id`, `type`, `role`, `name`, `mime`, `version`, and optional `viewId`. Metadata is accepted only for the connected source ID and pinned publication/revision; individual media versions must match. Model roles are `cover`, `view`, `gallery`, and `video`. Designer roles are `cover` and `view`. Masks, backgrounds, PSD files, malformed records, and other asset types are not product media. Upstream `url` values are replaced with local proxy URLs.

The product editor merges Printine media with merchant uploads. Merchants can choose an image cover, move media earlier/later, hide source items and restore them. Preferences use stable `source:<mediaId>` / `upload:<imageId>` keys in `store_product_media_preferences`; source refreshes preserve them and append newly available media. Existing `sourceImageHidden` keeps its legacy all-source-hidden meaning. Uploads remain independent of source refreshes.

`/api/admin/products/:id/media` reads the App/environment/pinned-version-scoped source gallery. Admin and public `/api/{admin|store}/product-media/:id/:mediaId` proxy bytes from the known Gateway endpoint, never an arbitrary metadata URL. Admin requires a session; public requires a currently available published product and rechecks hidden items. App keys remain server-side. MP4/WebM single Range requests and 206/416 headers are preserved; declared and actual MIME are validated and responses use private/no-store. Product-card covers resolve the current visible known image, skipping videos and stale preference IDs.

Overlapping media requests within the same running store share pending source JSON reads. Identity includes the database instance, Gateway origin, complete saved connection identity and encrypted credential, so separate stores, Apps and key rotations never share reads. Each database retains at most 128 pending reads; saturation falls back to a fresh request. Entries are removed immediately after success or failure, with no completed metadata cache: a later request still checks the current upstream publication and revocation. Media bytes and each request's local publication/hidden checks remain independent. This optimization applies within a Node process or Durable Object instance, whose database adapter is stable across requests; no sharing across worker isolates is required.

All runtime traffic uses the configured Gateway: ordinary local `http://127.0.0.1:18794`, production `https://api.printine.dev`. Storefront does not call Mockup directly or use the Developer Center control-plane port `18791`.

Gallery generation and Mockup migration `0032_product_media.sql` must be released first. Existing published models retain their old gallery until their details are saved and updated in Mockup Studio. Old detail APIs with missing `media` or an empty `media: []` retain single-cover compatibility. A malformed nonempty gallery or a mismatched version does not fall back to another publication. The store SQLite schema initializes the preferences table without replacing existing products.

## Saved customer design views

The product page shows the saved buyer design on each renderable view of its pinned Model version. Existing drafts with only a primary preview automatically generate missing views one at a time with the saved design document and the installed Printine renderer. The gallery adds each completed image immediately and reports progress; failed generation keeps completed images and offers a retry. Blank catalog images are not inserted as designed views.

`customization_preview_views` stores immutable PNG/WebP bytes by draft, revision, and known manifest view ID, scoped to the customer or guest owner. `/api/store/customizations/:id/preview?revision=…&viewId=…` serves those bytes privately. Uploads revalidate the current owner, draft revision, App/environment, pinned Model version, variant, placement IDs, and renderable view before storage. The original primary preview remains unchanged for cart and order compatibility; rendering a missing first view can create a primary only when none exists. Reloading a completed gallery reads saved images without rerendering.

Customization asset/context reads validate only the selected published product and coalesce its authenticated manifest requests in a bounded 15-second cache. Cache identity includes the Gateway origin, App/environment, connection verification identity, Model ID and version. Draft/image writes perform fresh publication validation, and context resolution rechecks the current connection and product after upstream reads.

## Refresh and resync

**Refresh Printine gallery** rereads the current pinned version without saving the product, changing its source, or discarding local media preferences. An App/environment mismatch or newer source version returns an actionable 409 error in the media section.

For an older Model product to receive a newly published gallery:

1. In Mockup Studio, save its details and update its listing to generate a new immutable published version.
2. In Storefront, use **Change model**, choose that same Model, and confirm the source change.
3. This existing resync operation rebuilds variants and returns the product to Draft, with store prices cleared. Review variant SKUs/prices and publish again. Merchant uploads and media order/hidden preferences remain saved; new source media is appended.

Refreshing the gallery alone cannot update a pinned publication. Storefront cannot generate missing source angles. Real catalog republishing is a separate operator action.

## Verification recorded on 2026-10-06

- Base gallery implementation retained from commit `771b528`; this continuation adds contract validation, empty-gallery compatibility, pinned-version error handling, and the refresh control.
- Focused media/storefront/App reconnection tests: **27 passed**. Focused ESLint, TypeScript check, and production build passed.
- A separate copied checkout, SQLite database, synthetic App identity, and loopback test Gateway exercised the actual production HTTP routes: media metadata and local URLs, video byte ranges/206/416, unknown IDs, hidden items, wrong MIME, version mismatch, explicit same-source resync, retained uploads/preferences, newly appended media, and Designer revocation. This did not use the ordinary App key or modify the ordinary store database.
- Browser checks against that isolated fixture covered Model gallery switching, actual H.264 video playback, two Designer WebP angles, merchant cover selection, hiding a source angle, Save, gallery refresh, and the saved public result. Fixture media are labelled synthetic acceptance assets; they are not real-model visual acceptance.
- Read-only browser verification at `localhost:3020` confirmed the existing shoe product `prd_31bd23f1-1b11-418f-a036-a4d40558c3ea` / Model `mdl_a50880008e43420f` version 5 still has a single legacy cover, which loads at 1024 × 1024. Full real-product gallery acceptance remains pending Mockup save/update listing and explicit Storefront resync. Buyer saved-preview behavior was inspected and preserved, not separately exercised with a real saved draft in this continuation.
- Changes remain local and uncommitted. No production deployment or real catalog republish was performed.

Files changed for this continuation: `lib/product-media.ts`, `lib/server/product-media.ts`, `lib/storefront-products.ts`, `app/(store)/products/printine/[id]/page.tsx`, `app/api/admin/products/[id]/media/route.ts`, `app/api/admin/product-media/[id]/[mediaId]/route.ts`, `app/api/store/product-media/[id]/[mediaId]/route.ts`, `app/api/store/printine-images/[id]/route.ts`, `components/admin/StoreProductEditor.tsx`, `components/admin/ProductMediaEditor.tsx`, `app/admin-globals.css`, `tests/product-media.test.mjs`, and this document. Existing unrelated dirty changes in shared files were preserved.

Validation: `node --test tests/product-media.test.mjs tests/storefront-products.test.mjs tests/product-app-reconnection.test.mjs`, `pnpm typecheck`, and the standard production build. Tests use isolated SQLite and synthetic upstreams, not real catalog credentials or production mutations.

## Saved design verification recorded on 2026-10-06

- The real saved shoe design for `prd_95a5c5e6-3658-430e-9390-5715a2b4178b` / Model `mdl_8f75f3227f614b53` version 6 generated all **7 renderable views** through the ordinary local Gateway. Browser verification covered switching to a different composition, loaded image dimensions, and persistence after reload. Some model views contain size-chart layouts; the gallery retains the actual Model view names.
- Focused customization gallery, media, App reconnection, and order idempotency suites: **31 passed**. Tests cover legacy primary compatibility, view ordering, immutable writes, owner/revision isolation, invalid view/MIME/version rejection, and coalesced context reads. Focused ESLint, TypeScript check, and production build passed.
- The production build ran in a copied checkout with a separate SQLite database, preserving the ordinary development server cache. No production deployment or catalog publication was performed; changes remain local and uncommitted.

Files changed for saved design views: `lib/customization-gallery.ts`, `lib/server/customization.ts`, `lib/server/customization-drafts.ts`, `lib/server/customization-previews.ts`, `lib/server/db.ts`, `db/schema.sql`, `app/api/store/customization-context/route.ts`, `app/api/store/customizations/[id]/preview/route.ts`, `components/SavedCustomDesignGallery.tsx`, `app/globals.css`, `tests/customization-gallery.test.mjs`, and this document. Unrelated existing changes were preserved.
