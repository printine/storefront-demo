# App order product images

> App correction: the Web already displays authenticated order `previewUrl` images. The App now loads that existing endpoint with Bearer authentication (or the existing guest credential) and prefers it over public covers. This fix does not require another Web deployment. The optional fields below only enhance public product-cover fallback.

The existing order JSON adds optional `productId`, `variantId`, and nullable `imageUrl` on each item. Deploy the Web project to expose these fields to the App; no schema migration is needed.

New orders save stable product/variant IDs and the public storefront cover URL alongside their frozen item metadata. Historical custom orders use the product identity already in their private snapshot to resolve a cover with the same storefront media ordering/hidden-image rules. The lookup is batched. It never opens the private design AST or matches products by title. Missing products/images or historical regular items without product identity return null, so the App can show its placeholder.

`imageUrl` is a public product image reference, distinct from the existing authenticated `previewUrl` for the purchased custom design. Customer ownership and order-preview authentication remain unchanged. The App resolves relative public image URLs against its configured HTTPS API origin and handles image errors with a placeholder.

Validation: order metadata tests 6/6, checkout snapshot test 1/1, TypeScript, affected-file ESLint, and production Next.js build with a temporary database pass. Full Web tests: 445/448; the existing two empty-BLOB failures under Node 22 and the missing sibling fulfillment-center integration remain unchanged.
