# Reuse a saved design across compatible specifications

A Full Custom product can reuse an owned, saved design when another specification uses the same immutable Printine model version and print geometry. Store SKU text does not control this relationship.

- The selected specification's own saved design takes priority. Switching sizes never automatically replaces it.
- Otherwise the gallery looks for the design just selected on the previous size, or the latest compatible owned design when opening the product directly. The read endpoint only advertises a candidate; the existing mutation endpoint creates the target-size draft.
- Compatibility requires the same store product, model ID and version, App and environment, placement IDs, physical print-area dimensions, and mask assets. The source must retain its current variant mapping and an approved primary preview. A fresh Gateway context is checked before copying.
- The new draft retains editable design objects, backgrounds, partial-customization settings, primary preview and completed per-view previews. Its store variant ID and Printine source variant ID are rewritten to the selected specification.
- Copying is atomic in Node SQLite and Cloudflare Durable Object SQLite. Each size keeps an independent revision history. Existing cart lines and frozen orders retain the original draft, specification and preview bytes.
- Customer and guest ownership checks remain in force. A signed-in shopper can reuse a guest draft still owned by their browser; the new account-owned preview remains private.
- Different model versions, print geometry, products or App environments need a separate design. Older drafts without a saved print-area snapshot are not silently transferred.

## Verification

`tests/customization-gallery.test.mjs` verifies independent size drafts, preserved previews and editor settings, target variant/cart validation, existing target designs, ownership, geometry and source changes. `tests/cloudflare-database.test.mjs` covers server-side copies of large preview chunks and their retention during garbage collection.

Local browser verification used a real saved shoe design: size 35 to 36 kept the same artwork and preview bytes, displayed all seven mockup angles, and added a size-36 item to the bag while the original size-35 line stayed unchanged. The added test cart line was removed afterwards; no checkout or fulfillment order was created.
