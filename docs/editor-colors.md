# Store editor color palette

Admins maintain a shared color palette in the **Editor colors** section of `/admin/settings`, at `/admin/settings/editor-colors`. The page offers a color picker, HEX input, an optional name, add/remove, move up/down and save. It holds at most 64 unique colors, accepts `#RGB` / `#RRGGBB`, and stores them as uppercase six-digit HEX. The palette starts empty and no default colors are added; with an empty palette the editor keeps its own custom color picker.

## Admin API and storage

`GET /api/admin/settings/editor-colors` requires a valid admin session; staff can read.

`PUT /api/admin/settings/editor-colors` requires owner/admin, the existing same-origin mutation check and `x-printine-request: 1`. Request and response format:

```json
{"version":1,"colors":[{"name":"Forest green","hex":"#234D3C"}]}
```

The first read returns `version=0`. Every save increments the version; submitting a stale version returns 409, the page keeps the current draft, and the admin can choose **Discard & reload**. Saving runs in a synchronous transaction, so the version check and write stay atomic in both Node SQLite and the Durable Object.

The configuration is stored as the `editor_colors_v1` JSON record in the existing `catalog_meta` table. There is no new table or migration, and it is not tied to the Printine connection record, key, App/environment or Gateway asset permissions. Owners and admins can publish; staff cannot write.

## Editor read API

`GET /api/v1/editor/colors` is a public, read-only configuration endpoint served by the store itself. It takes no query parameters. Response:

```json
{"success":true,"data":["#234D3C","#C65038","#F4EBDD"]}
```

Colors keep the admin order and only HEX values are exposed; admin names, version and admin information are not included. An empty palette returns `data: []`. Responses use `Cache-Control: no-store`, so a newly opened editor reads the latest saved palette. A storage read failure returns 503 with a safe error message; a read failure is never disguised as an empty palette. HEAD returns 405.

This is non-sensitive public store configuration, so anonymous reads are allowed and no customer draft, App key, `assets:read` or upstream connection is required. The font, shape and clipart proxies keep their existing permission and ownership checks; see the [editor asset proxy](pod-editor-assets-proxy.md). The legacy `/api/v1/settings/editor` path is not added.

## SDK integration and release status

The host's `editorLibraryAdapters` provides `colors.list: () => Promise<string[]>`, which calls the endpoint above. Errors are passed to the host for display and the Promise is rejected. The contract matches the SDK maintainers' source fix in commit `cc7d30d5f7e8ef0334bb010a788f0944b0773477`; the installed SDK files are not modified.

The store depends on the released npm package `@printine/pod-editor 0.1.13`. The pnpm lockfile records the registry version and integrity hash, and the old local link has been removed. The host uses the SDK's own `DesignerLibraryAdapters` type, with no patch, type augmentation or temporary package path.

Verified in an isolated environment with the released `0.1.13`: after saving three colors in admin, the SDK's Background → Swatches panel shows the same three colors in the same order, and choosing a preset updates the current color and the canvas. Initialization no longer calls the legacy `/api/v1/settings/editor`.

## Verification

- All 258 tests pass: roles/sessions/CSRF, HEX/duplicate/count limits, version conflicts, transactions, anonymous reads, no Gateway connection, empty palette and error handling.
- Browser verification with isolated data covers adding, reordering, saving and the editor endpoint; the 390px mobile layout has no horizontal overflow.
- A clean install from the frozen lockfile builds for Cloudflare using the released registry package 0.1.13. No real customer data, orders or production palette were touched.

```sh
node --test tests/editor-colors.test.mjs tests/editor-assets-client.test.mjs
node scripts/preview-editor-colors.mjs
# Also verify /sdk using the installed released SDK.
EDITOR_QA_SDK_ROOT=node_modules/@printine/pod-editor node scripts/preview-editor-colors.mjs
```

The preview script reuses the real components and API with in-memory SQLite and a synthetic owner session, and listens only on loopback. The palette flow verifies the real color callback; the other public asset catalogs are empty in this palette-only fixture, and the asset flow has its own acceptance script.
