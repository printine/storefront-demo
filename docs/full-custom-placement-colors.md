# Full Custom preview placement colors

The Full Custom editor correctly saves independent placement colors. Previously, the storefront generated additional saved gallery angles with SemiRenderer's default global-color behavior: the first printable placement's color filled other printable masks too. A red rear strap could therefore turn an uncolored bag body red. The original editor preview was correct.

The storefront now opts into `colorMode="placement"` when generating Full Custom saved angles or a fallback preview. Each placement uses its own color. Existing Easy Customize calls retain the SDK's default global behavior. Neither the Full Designer implementation nor the Render/Mockup services are changed.

## Official SDK dependency

The storefront pins official `@printine/pod-editor@0.1.16` without a package patch. Run `pnpm install --frozen-lockfile` normally. The npm release's `gitHead` is `6d73bbd1ec5b2de09d8deff6a45ba1672c095ced`. Its shared SemiRenderer runtime, PixelMap runtime and SemiRenderer declarations are byte-identical to the previously installed fixed implementation, so the existing `placement-colors-v2` preview cache remains valid.

Previously, official `0.1.15` used a reproducible `pnpm.patchedDependencies` patch limited to SemiRenderer and its independent PixelMap chunk. The original source fix and browser fixture tooling remain on SDK branch `codex/pod-editor-placement-color`, commit `0b40c02`. The maintainer published `0.1.16`; the storefront now removes that temporary patch and consumes the official package directly. The Full Designer body is unchanged apart from its shared PixelMap chunk import.

The `0.1.16` upgrade passed a frozen-lockfile install, all 460 storefront tests, TypeScript validation, and 22 browser pixel scenarios against the installed package's public SemiRenderer entry. The consumer bundle check retained advanced text registration and excluded Pixi, Babylon and Full Designer from the initial 2D import graph (407029 decoded bytes / 122362 gzip bytes). Only the SDK dependency changed in the lockfile; all transitive versions remain pinned.

The OpenNext build passed and implementation `4b3da87` was pushed to main. Cloudflare version `56d3e34d-91c2-4384-aece-524dd355e26e` was verified active at 100% on 2026-10-22. On the real PVC product, previously uncached angle 4 rendered and saved with a white body, black front strap and red rear strap. Returning from the Full Designer retained the saved angle and five of seven ready views. The Full Designer loaded the existing artwork and its correct preview; no design edit or save, cart, order or payment action was performed.

## Cache and data preservation

Derived angles use renderer version `placement-colors-v2` and an additive `customization_preview_view_versions` table. Only matching-version angles appear in the current gallery. Old derived bytes are retained, while missing current-version angles are regenerated on demand. Original saved previews, design documents, cart snapshots and frozen order artwork are unchanged. Requests from older clients cannot populate the current renderer cache.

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
