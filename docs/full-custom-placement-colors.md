# Full Custom preview placement colors

The Full Custom editor correctly saves independent placement colors. Previously, the storefront generated additional saved gallery angles with SemiRenderer's default global-color behavior: the first printable placement's color filled other printable masks too. A red rear strap could therefore turn an uncolored bag body red. The original editor preview was correct.

The storefront now opts into `colorMode="placement"` when generating Full Custom saved angles or a fallback preview. Each placement uses its own color. Existing Easy Customize calls retain the SDK's default global behavior. Neither the Full Designer implementation nor the Render/Mockup services are changed.

## Official SDK dependency

The storefront pins official `@printine/pod-editor@0.1.17` without a package patch. The npm release's `gitHead` is `09c65059c5ec79bbc6c1e7d6e49ed1772f4772f2`; its integrity is verified against the official npm registry. Run `pnpm install --frozen-lockfile` normally.

Version 0.1.17 incorporates the independent placement-color behavior and the normal/multiply correction below. Its embedded PixelMap Worker is byte-identical to the patched 0.1.16 Worker (SHA-256 `ccc27b989c6ba0ba1b6b6f61d1f82c8e7834cb82129374b8a082b1dca9928393`). The `placement-blend-v3` cache remains valid. Public exports, declarations, dependency ranges and peer requirements are unchanged; the added scoped `.inline` CSS utility does not affect the rendered pixels.

Earlier, official 0.1.15 required a placement-color patch; 0.1.16 incorporated that fix but still required the separate Worker blend correction. The original source fixes remain on SDK branches `codex/pod-editor-placement-color` (`0b40c02`) and `codex/pod-editor-color-blend` (`637d48e`). Both temporary package patches are now removed.

The official 0.1.17 upgrade passes a frozen-lockfile install, all 501 storefront tests, TypeScript validation, the Cloudflare OpenNext build, and 30 actual GPU pixel scenarios against the installed public SemiRenderer entry. The consumer initial 2D bundle retains advanced text registration and excludes Pixi, Babylon and Full Designer (406987 decoded bytes / 122406 gzip bytes). Only the SDK version and patch metadata change in the lockfile; all transitive dependency versions and platform metadata remain pinned.

The `0.1.16` upgrade passed a frozen-lockfile install, all 460 storefront tests, TypeScript validation, and 22 browser pixel scenarios against the installed package's public SemiRenderer entry. The consumer bundle check retained advanced text registration and excluded Pixi, Babylon and Full Designer from the initial 2D import graph (407029 decoded bytes / 122362 gzip bytes). Only the SDK dependency changed in the lockfile; all transitive versions remain pinned.

The OpenNext build passed and implementation `4b3da87` was pushed to main. Cloudflare version `56d3e34d-91c2-4384-aece-524dd355e26e` was verified active at 100% on 2026-10-22. On the real PVC product, previously uncached angle 4 rendered and saved with a white body, black front strap and red rear strap. Returning from the Full Designer retained the saved angle and five of seven ready views. The Full Designer loaded the existing artwork and its correct preview; no design edit or save, cart, order or payment action was performed.

## Color blend correction — 2026-10-24

The saved-angle PixelMap Worker hardcoded `multiply` for colored artwork and color-only masks, even when the published Model declared `normal` (or numeric `0`). Dark source photos therefore crushed the design colors; white source photos hid much of the difference. The Full Designer uses a separate design-layer composition path, which explained its brighter preview. This storefront path does not call the remote Render API.

The fix respects each layer's configured normal/multiply mode, including numeric `0`/`2`, and keeps the old multiply fallback when no mode is supplied. Pure-color layers also respect opacity. Colored artwork and its fill are composed before applying mask alpha once, preventing colored fringes at translucent edges. Original photos, mask geometry, covers, saved designs and order artwork are not modified or whitened.

Before the official 0.1.17 release, `patches/@printine__pod-editor@0.1.16.patch` changed only the embedded Worker literal in `dist/pixel-map-BLlgu5Ix.js`; the surrounding client/API modules remained official 0.1.16 bytes. The unpatched chunk SHA-256 was `67ba5c6213929aaeae4fe99e13c4c5335ddb93e31bc2d16bdbe157b436f522f6`. Version 0.1.17 supplies the same corrected Worker directly, so the temporary patch is removed.

Derived gallery previews now use `placement-blend-v3`. Old `placement-colors-v2` images remain stored but are neither served as current derived views nor accepted from old tabs. Original approved primary previews and frozen order snapshots stay compatible. Missing angles regenerate only when requested; a renderer-version conflict asks an old tab to reload.

The SDK source fix is commit `637d48e` on `codex/pod-editor-color-blend` in `printine/printine-pod-editor`. Its parent is the previously verified placement-color fix `0b40c02`. At the 0.1.16 maintainer handoff, GitHub lacked npm 0.1.16's `gitHead` (`6d73bbd1ec5b2de09d8deff6a45ba1672c095ced`), and the older working tree had other API/type differences from the npm package. The handoff therefore required applying the small Worker fix to the actual npm source; official 0.1.17 now includes the corrected Worker.

All 30 local GPU pixel regressions pass, including dark normal and multiply surfaces, their numeric equivalents, independent colors, warm caches, view changes, explicit global colors, opacity, translucent masks, and the placement-mode Pixi fallback. The same saved Model v6 / design revision 2 renders all eight angles. Outside the combined printable masks plus a 2-pixel sampling margin, 2,090,401 compared pixels remain byte-identical; this does not certify physical material or lighting quality. Private same-input Model v6 / design revision 2 images are kept outside Git. These fixture checks do not claim every blend mode or production Render API parity.

## Cache and data preservation

Derived angles use renderer version `placement-blend-v3` and an additive `customization_preview_view_versions` table. Only matching-version angles appear in the current gallery. Old derived bytes are retained, while missing current-version angles are regenerated on demand. Original saved previews, design documents, cart snapshots and frozen order artwork are unchanged. Requests from older clients cannot populate the current renderer cache.

## Angle navigation

The saved-design gallery lists every available angle in manifest order. Existing previews switch immediately; selecting an empty slot prepares that specific angle without generating intervening views. The previous image remains visible with a preparation indicator. The latest selection wins, so a superseded result cannot replace the selected image. Idle SDK composition is paused while its model and texture caches remain reusable.

Entering the page still reads only the saved summary and existing images. Editable data and model context load only after an uncached angle is requested (or when a legacy draft has no initial cover). Failed angles can be retried in place. If saving fails, the generated local image stays usable and **Retry save** resends the same image without rendering it again. Keyboard arrows, Home and End move focus through the angle picker; Enter or Space activates the focused angle. Small screens scroll the picker horizontally.

## Validation

- 448 storefront tests pass, including ownership/revision checks, cache isolation, order immutability and existing Google/Stripe behavior.
- Typecheck, changed-file lint and the Cloudflare OpenNext build pass.
- The installed, patched official package passes 22 browser pixel scenarios covering independent colors, transparent artwork, cleared/warm caches, reordered layers, view switching, explicit global overrides and the Pixi fallback.
- The real PVC bag's saved document and the same assets produce a white body, black front strap and red rear strap with the fixed package. Running the actual Render service engine locally with the same inputs produces the same result. This is an engine comparison, not a claim of live Render API acceptance.
- The release preserves the already deployed customer sign-in and checkout commits `209b5a1`, `4fffd28`, and `2e62e2f` alongside the remote main branch.

Private design fixtures and captured images are kept outside Git. The checked-in fixture servers serve local test data only and do not submit orders or save designs.

## Production verification — 2026-10-22

Storefront implementation `82a0bd5`, production-preservation merge `77a65ba`, and documentation `79626c1` were pushed to main. Cloudflare version `05d2102d-a740-4d7c-a347-6d8588bcf639` is active at 100%. The source SDK fix is pushed as `0b40c02` on `codex/pod-editor-placement-color`.

On the original `/products/printine/pvc-9fb78a58` route, the authenticated browser showed the saved primary immediately after its summary loaded. Selecting **Load another view** generated the corrected second angle: white body, black front strap, red rear strap. The new preview saved successfully; reloading the page and selecting that angle again retained the correct colors. No design was edited or resaved, and no cart/order/payment action was taken.

Public checks returned HTTP 200 for home, shop, the product route, `/api/store/account/providers` and `/api/store/checkout/config`. These confirm route availability, not a new sign-in or payment transaction. The primary local checkout was fast-forwarded to the release, and a frozen-lockfile install reproduced the patched SDK dependency successfully.

## Angle picker production verification — 2026-10-22

Interaction commit `764ca46` was pushed to main and deployed as Cloudflare version `ef3226fe-031b-412a-bafd-3af7f31ff54a` at 100%. All 460 tests pass, including 16 UI cases for direct angle selection, stable media IDs, rapid changes, shared preparation failures, callback isolation, upload retry deduplication and full-angle arrow/swipe navigation. Changed-file lint, TypeScript validation and the release OpenNext build pass.

A local browser fixture using the real UI and synthetic transports verified the 390px layout without page overflow, keyboard focus/activation, preserved primary images during preparation, and a failed save retried with one render and two uploads. Its initial counters remained one summary and zero design/context/render/upload operations before an uncached angle was selected.

On the real PVC product, the browser directly selected missing angle 7 while only angles 1–3 were ready. The current image stayed visible, angle 7 became selected and saved successfully, and angles 4–6 remained ungenerated. Reloading retained the new preview. Zooming, navigating the lightbox and returning to the product kept the selected image consistent. Home, shop, product, account-provider and checkout-config routes returned HTTP 200. No design or order was edited.
