# Admin product library

`/admin/products` supports table and grid views. Both views show the saved cover, product title, source, customization mode, variant count, starting price and status, and link to the same product editor. Search matches title, slug and store SKU in either view. Customer experience (Full Custom, Easy Customize, Ready to buy, Standard) and Status (Published, Draft) filters combine with search. Switching layouts preserves the active filters; Clear filters resets both dropdowns and the search. The count shows matching versus total products. The selected view is remembered in this browser with `printine-admin-products-view`; switching still works when browser storage is unavailable.

Covers load lazily through the authenticated `GET /api/admin/products/:id/cover` route. Drafts are supported. The resolver follows the editor's saved upload/source ordering and hidden preferences, skips videos and stale source IDs, and reads the current Model gallery while preserving the product's pinned template. Designer artwork remains bound to its approved revision and App/environment. Merchant upload covers avoid upstream catalog requests where the saved ordering permits. If the catalog is unavailable, a visible merchant upload can still be used. Missing covers use an image placeholder rather than a title initial. Cover responses are private/no-store and require an active admin session, including staff read access.

## Bulk publication status

Owners and admins can select products in either layout and use **Publish selected** or **Unpublish selected**. Switching layouts retains the selection; changing search or filters clears it. A batch contains at most 100 products, and Select all applies to the current matching results (the first 100 when there are more). Staff and read-only demo visitors have no bulk controls; the API also rejects their writes.

`POST /api/admin/products/bulk` accepts `{ productIds: string[], status: "published" | "draft" }`. It returns per-product outcomes (`updated`, `unchanged`, `failed`) and totals. Successful products update immediately; failures remain selected with their reason for correction and retry. Already matching statuses are skipped. Repeating a request does not rewrite unchanged products.

Unpublishing uses a local transaction and does not contact Printine. Publishing reuses the individual editor's active-SKU pricing, source revision, model, App and environment checks, with at most four concurrent validations. Service failures stop further queued Printine validations; local manual products can still publish. A batch stops starting more work after 25 seconds and reports remaining products for retry. Concurrent source or price edits are rejected, while unrelated merchant content is preserved. Neither operation rewrites variant IDs, designs or frozen orders.

## Verification and preview release

- `node --test tests/*.test.mjs`: 284 passed for the combined product-library and performance release, including authenticated draft covers, upload/source priority, hidden media, missing products and upstream/App failures.
- TypeScript, focused ESLint, `git diff --check` and the isolated Cloudflare production build passed.
- Browser QA covered both layouts, SKU search combined with experience/status filters, empty results, clearing filters, cross-view filter retention, view persistence, missing-image fallback and a 390px grid without page overflow. Live verification loaded all 13 available Printine covers; the two manual products without images show placeholders.
- The product library is included in the source release together with the storefront performance improvements; combined-release validation is recorded in [performance.md](performance.md).

During this release, Wrangler 4.149.0 version-based deployments reported the new version at 100%, but the existing Durable Object continued returning the previous HTML and route set, while static assets had already switched. The observed mismatch persisted after an immediate code update request. A full Worker upload using Wrangler 4.45.0 activated matching application code and assets. This was an isolated deployment CLI invocation; the project's dependency versions were unchanged:

```sh
OPEN_NEXT_DEPLOY=true pnpm --package=wrangler@4.45.0 dlx wrangler deploy --config wrangler.jsonc
```

Do not treat the upload result alone as release proof. Verify the active version, an unauthenticated cover request returning 401, the canonical admin page referencing the current build's chunks, and the authenticated table/grid with real loaded covers. No schema migration or product mutation is needed for this UI change.
