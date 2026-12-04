# POD editor public asset proxy V1

The store implements the standard same-origin, read-only public asset proxy at `GET /api/v1/editor/*`, reusing the server-side `printineRequest` and the existing encrypted App key connection record. At runtime the path is browser SDK → store proxy → fixed Printine Gateway → public asset service. Separately, the store serves its own `/api/v1/editor/colors` palette endpoint, which reads store configuration directly and does not call the Gateway; see [Store editor color palette](editor-colors.md).

The implementation follows the Printine Developer Center's POD SDK server-side API proxy guide, asset contract and OpenAPI. No legacy path aliases, redirects or anonymous asset-service fallbacks are added, and the installed SDK files are not changed.

## Configuration and authorization

The store reuses `PRINTINE_API_BASE_URL`, `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` and the existing encrypted key storage in Admin → Settings → Printine. The new `STORE_PUBLIC_ORIGIN` is the store's exact origin as configured by the deployer: HTTPS in production, with loopback HTTP allowed locally. Generated file links never use the Host or forwarded headers. `.env.example` sets `http://localhost:3020`, and `wrangler.jsonc` configures `https://demo.printine.dev` for the demo.

Every read requires:

- The current signed-in customer or guest editing session actually owns a draft for a currently published Full Custom product, and the product, SKU, frozen Model/version and App/environment still match. A forged guest cookie with a valid format is not enough.
- The current server-side connection explicitly includes `assets:read`. `models:read` and `designs:read` cannot substitute for it, and the client does not choose the App, Workspace or environment.
- At most 30 list requests and 240 file requests per minute per editing identity, and 180/900 per store; at most 12 concurrent reads per identity and 24 per store. Normal grid and font-preview bursts queue briefly, with up to 64 pending requests per identity and 128 per store, waiting at most 15 seconds; only beyond that does the proxy return 429. Completion, errors and cancellation release their slots, and cancelled queued requests never reach upstream. Rate-limit state lives in the current instance's database scope; it is not a platform-wide billing limit across replicas. The Gateway's own App rate limits still apply.

When the permission is missing, the admin page clearly shows assets as unavailable and explains how to tick POD editor assets when rotating the key in Developer Center, then update the store key. Each App/environment has at most one active key, and rotation revokes the old key immediately.

## Allowed endpoints

| Standard path | Behavior |
| --- | --- |
| `/api/v1/editor/fonts` | Full font family/variant list by default; paginated when page/limit are given |
| `/api/v1/editor/shapes` | SVG shapes, paginated by default |
| `/api/v1/editor/clipart-categories` | Full category list with nested active clipart by default |
| `/api/v1/editor/cliparts` | Standalone clipart, filterable by category_id |
| `/api/v1/editor/fonts/{family}/variants/{variant}/file/{filename}` | Font binary |
| `/api/v1/editor/{shapes,cliparts}/{id}/{file,thumbnail}/{filename}` | Shape/clipart binary |
| `/api/v1/editor/clipart-categories/{id}/thumbnail/{filename}` | Category thumbnail |

Only GET is supported; HEAD and other methods never read upstream. Lists accept search, page and limit, and cliparts also accept category_id; files accept only a single `v=<64 lowercase hex>`. Unknown or repeated parameters, out-of-range pagination, path traversal, encoded separators, arbitrary URLs, non-catalog resources and caller identity spoofing are rejected. Browser-originated Authorization and `x-printine-*` identity/service headers are rejected. Native apps can use a Bearer access token verified locally by the store; cookies and Bearer tokens are used only for local session checks and are never forwarded to the Gateway.

Successful responses keep the `success/data` shape, including `pagination.total_pages`, tag objects, nullable thumbnails and nested cliparts in categories. Fonts and categories are not forced into pagination. Only declared URL fields are rewritten, mapping the allow-listed fixed Gateway origin to the configured store origin while keeping the path, real file extension and v; R2 keys are never constructed.

Binaries are streamed directly with their original bytes and actual MIME type, and respond with `private, no-store`, `nosniff` and a CSP that prevents SVG documents from executing. They are not converted to Base64, buffered whole, or forwarded with upstream cookies, credentials or internal identity headers, and redirects are not followed. Both the declared and actual stream size are limited to 25 MiB, and reading stops on cancellation. List JSON is capped at 16 MiB; exceeding it returns an explicit error rather than a truncated, successful empty catalog.

TTC metadata may still say format=ttf; the URL must keep `.ttc`, and the response is `font/collection`. A successful font transfer does not mean every browser can load TTC directly. Real browser FontFace checks used TTF; TTC was checked for exact transfer and MIME type.

A wrong v, or a disabled or replaced asset, returns the upstream 404; there is no fallback to cached old files. Upstream 401/403/503 keep their status, a safe error code and a sanitized request_id, with the message replaced by configuration guidance; raw error text, credentials and stack traces are never returned.

## SDK integration

The installed version is the released npm package `@printine/pod-editor 0.1.13`. `FullCustomDesigner` uses its official `adapters.library.fonts.list`, `shapes.list` and `clipart.listCategories`; `lib/editor-assets-client.ts` calls the three standard catalogs above directly and converts the results into SDK view models. The backend response format is not changed to the SDK's items/pageSize. Font errors are first passed to a host alert and then thrown, so the SDK's internal catch cannot present a permission failure as an empty catalog.

`assetBaseUrl` is set to the current store origin, which stops the SDK from calling the old Asset Center by default. The existing private customer image adapters, Model proxy and Easy Customize fixed-revision proxy keep their own access rules and are not mixed into the public library.

SDK 0.1.13 officially supports `adapters.library.colors.list`, and the host calls the store's own `/api/v1/editor/colors`. The old release's default `/api/v1/settings/editor` call has been removed, and browser acceptance of the released package showed no requests to the old path. All proxy paths use the standard catalogs, with no legacy path aliases, global fetch interception or SDK file patches. Short-lived tokens, direct browser-to-Gateway calls, private developer libraries and cross-origin iframe sessions are not supported by this store.

When a Full Custom design is saved, public PNG/JPEG/WebP bitmap clipart (the same formats as the existing private image contract) is read through the same server-side App key using the allowed clipart file and v. It is stored with the customer's existing private original-image storage, quota and ownership checks, and rewritten to a private image ID in this store. Vector objects keep their original path/transform and are not rasterized. GIFs can be streamed through the proxy, but this does not widen the existing original-image format contract; file references that cannot be archived fail with an explicit error on save. This private original persistence is not a public file proxy cache.

## Acceptance record (2026-10-13)

Verified with isolated SQLite, a simulated Gateway/App key and a local browser; no real customer data, production keys or permissions were read or changed.

- Standard list format, full catalogs by default, explicit pagination, nested URL mapping, extension/v preserved.
- Binaries readable before the full content arrives; exact bytes, MIME/TTC, 25 MiB declared/actual limits and release on cancellation.
- Valid customer/guest editing context; forged cookies, a different App/environment, unpublished products, Host/origin spoofing, malicious URLs/paths/queries/headers and a missing scope are rejected.
- Upstream 401/403/503/404, sanitized request_id/error code, connection changes and rate limiting; errors never become empty catalogs.
- Bitmap clipart from the new paths is saved as the owner's original image, keeping its actual bytes and vector geometry.
- Real browser FontFace loading of TTF, Fabric reading of SVG/clipart and PNG canvas export pass; a local 2,369,592-byte TTC transfers as font/collection. That system test font is used locally only and is not bundled or published.
- Shape, clipart, font and color requests from the actual SDK 0.1.13 all use the standard paths: 15 asset responses returned 200 and there were 0 requests to old paths.

Reproducible checks:

```sh
node --test tests/editor-assets.test.mjs tests/editor-assets-client.test.mjs
pnpm typecheck
node scripts/preview-editor-assets.mjs
```

After starting, the browser fixture prints a temporary loopback address and offers Run FontFace and canvas checks, Open actual SDK and Request report. It creates only in-memory synthetic drafts and no orders. By default it uses the macOS system fonts Arial/Helvetica; on other systems, point `EDITOR_QA_FONT_PATH` and `EDITOR_QA_TTC_PATH` at valid local test fonts. Stopping the process releases the in-memory database and deletes the temporary browser build.

These results are not a production end-to-end test with a valid live `assets:read` key. Once the SDK prerequisites pass, confirm the store key's permissions and re-check the read-only catalogs, files and the actual editor page before releasing; do not rotate keys or create real orders just for acceptance.

## Dependency baseline

`package.json` pins `@printine/pod-editor` to `0.1.13`, and `pnpm-lock.yaml` now points at the released registry package instead of the old sibling link, with its integrity hash recorded. A clean `pnpm install --frozen-lockfile` and `pnpm build:cloudflare` in an isolated directory succeed without relying on an existing node_modules or a temporary npm pack. Reproducible builds use the pnpm lockfile.

## Native App Bearer compatibility (2026-10-27)

The asset catalog and file proxy at `/api/v1/editor/*` accepts `Authorization: Bearer pat_...` issued by the existing App sign-in API. It reuses `customerFromRequest` to check the access token's expiry, rotation/revocation state and account status. An invalid or expired Bearer token returns 401, and the App can follow its existing single refresh-and-retry flow; when Authorization is present, the proxy never falls back to a valid sign-in or guest cookie.

Bearer requests to this endpoint are meant for native network clients and do not carry `Origin` or `Sec-Fetch-Site`; a Bearer request with those browser-origin headers returns 403, and browsers keep using the existing customer cookie or `printine_customization_guest`. `x-printine-*` identity headers are still rejected. These header checks do not replace token verification.

After identity verification, the account must still own a valid draft for a currently published Full Custom product. App/environment, frozen Model/version, SKU, connection permissions, rate limits, the fixed upstream and file size rules are unchanged. Client Bearer tokens and cookies are never passed to the Gateway or echoed in responses. No new dependencies, database migrations or configuration are added.

Regression tests use in-memory SQLite, real App token/account checks and a simulated Gateway. They cover native catalog/file reads, expiry and refresh, rotation/revocation/disablement, invalid Bearer tokens not falling back to cookies, cross-account and missing-draft rejection, Web/guest cookie compatibility, and credentials never leaving the store.

Checks: `node --test tests/editor-assets.test.mjs tests/editor-assets-client.test.mjs tests/editor-colors.test.mjs tests/app-auth.test.mjs` **44/44 passed**; `tsc --noEmit --incremental false` and ESLint on affected files pass.
