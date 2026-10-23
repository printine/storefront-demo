# Homepage personalization artwork

Generated on 2026-10-22 with the built-in `image_gen` tool. The three images share natural window lighting, warm cream backgrounds, sage/forest green and terracotta accents. They are static personalization inspiration; visitors enter the actual catalog and editor through `/shop`.

| Asset | Project path | Delivered size | Role |
| --- | --- | --- | --- |
| Canvas tote | `public/hero/personalized-tote.webp` | 900 × 1125, 177946 bytes | Artwork example, primary hero photograph |
| Named mug | `public/hero/personalized-mug.webp` | 560 × 560, 25676 bytes | Personal text example |
| Monogram cap | `public/hero/personalized-cap.webp` | 560 × 560, 25340 bytes | Initials example |

The generated originals were retained separately. Sharp encoded the project copies as WebP at quality 84 without changing their composition. The combined image payload is about 224 KiB. `HeroShowcase` is a static Server Component with fixed image dimensions and no upload controls, editor dependencies or timers. Only the tote is preloaded.

## Final generation prompts

### hero-tote

Use case: product-mockup. Asset type: a premium personalization storefront's editorial hero photograph, portrait 4:5 composition. Create one exceptionally realistic fashion product photograph of a natural ivory heavy cotton canvas tote bag, standing on a warm cream studio floor against a quiet pale sage plaster wall. Entire tote including both handles fully visible, generous breathable margins, three-quarter front view, bag fills about 74% of frame. Beautiful large original terracotta sun illustration with botanical curves and the single exact word "SUNDAY" in confident dark-olive vintage serif lettering screen-printed on the tote. Make the printed ink visibly follow the woven canvas and natural folds. Real thick cotton handles, sewn seams, subtle irregular fabric texture, relaxed authentic silhouette. Warm late-morning window light from upper left, soft directional shadows cast to the right, restrained art direction, premium independent design-store campaign, 85mm product photography. Warm off-white, sage, terracotta and dark olive palette. Believable tactile materials and physical construction. No humans, no hand, no props blocking product, no watermark, no UI, no badge, no border, no extra typography outside the product, no plastic sheen, no floating object, no CGI look. This is aspirational example merchandise for a demo website, not a specific existing SKU.

### hero-mug

Use case: product-mockup. Asset type: premium personalized merchandise campaign product photo, square composition. One exceptionally photorealistic cream ceramic coffee mug with a subtle terracotta-colored interior and a beautifully proportioned handle at the right, resting on a quiet warm sand stone surface. A personal name printed on the front, exact lowercase text "mila" in large elegant dark terracotta serif lettering; small simple terracotta star below it. Keep full mug and full handle inside frame, mug centered with about 18% breathing room, viewed close-up from slightly above. Soft warm directional natural window light from upper left, refined real glaze highlights and subtle ceramic texture, realistic contact shadow, warm pale peach plaster background. Premium independent design-store still-life photography, tactile, understated, editorial. Palette coordinates with ivory canvas, terracotta ink and sage green. No people, no hands, no flowers, no coffee splash, no extra objects, no watermark, no UI, no border, no extra text outside mug, no CGI look. Aspirational personalization example for a demo storefront, not a specific existing SKU.

### hero-cap

Use case: product-mockup. Asset type: premium personalized merchandise editorial campaign product photo, square composition. One exceptionally photorealistic washed dark forest-green cotton baseball cap with a single tasteful ivory embroidered capital letter "M" on the front. Close enough to see individual embroidery thread relief, brushed cotton grain, six-panel seams and authentic stitching. Cap sits naturally on a warm ivory plinth, viewed three-quarter front with the brim pointing slightly left, complete cap and brim inside frame with generous 16% breathing room. Pale warm ivory studio backdrop, soft late-morning natural window light from upper left, gentle grounded contact shadow. Restrained Scandinavian independent design-store campaign aesthetic, 85mm product photography, excellent physical realism. Palette coordinates with cream, dark olive, sage and terracotta. No people, no heads, no hands, no other logos, no watermark, no UI, no border, no extra typography outside cap, no glossy plastic, no CGI look. Aspirational monogram personalization example for a demo storefront, not a specific existing SKU.

## Validation

The local homepage was inspected at 1137px and in real-page iframe viewports of 390px and 320px. All three images loaded at their declared dimensions; the desktop document and viewport were both 1137px wide. The hero contains no inputs or upload fields, and the showcase has no simulated controls. The primary link opens the actual `/shop` catalog. Small-caption colors and sizes were adjusted for legibility.

All 460 existing storefront tests, TypeScript validation, changed-file lint and the Cloudflare OpenNext build pass. The gallery interaction release was merged unchanged before building this hero release.

## Production release

The hero implementation and gallery-preservation merge (`703af8b`, `8821e25`) were pushed to main with provenance documentation `385139d`. Cloudflare version `214faf32-1795-47e1-9a67-f60c0169d357` was verified active at 100% on 2026-10-22. The real homepage browser rendered all three images at their declared dimensions, with a 1137px document matching the viewport and no hero input controls. Home, shop, the PVC product route and all three public WebP URLs returned HTTP 200; downloaded image byte counts matched the project files. Local and production test-payment copy continues to reflect each environment's existing settings.
