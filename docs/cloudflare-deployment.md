# Cloudflare demo deployment

## Architecture

`demo.printine.dev` is a Cloudflare Workers custom domain. OpenNext runs the Next.js app on Workers; Workers Static Assets serves public files and JavaScript. Dynamic requests use the `STOREFRONT_DATABASE` binding and the stable Durable Object name `demo-v1`.

The object owns persistent SQLite storage. `database-context.ts` carries that database through the request, and `databaseTransaction` uses Durable Object `transactionSync` for atomic writes. Local development continues to use Node SQLite and `BEGIN IMMEDIATE`/savepoints. No container, local tunnel, local disk or developer laptop is required online.

Cloudflare SQL rows have a 2 MB limit. The adapter stores file bytes in 128 KB content-addressed chunks within the same database transaction, validates hashes on reads, preserves original file sizes for quotas, and removes orphaned chunks using a daily alarm. Large text values are also chunked. Private images and order artworks retain the existing owner/session checks. This is a single-store demo architecture; the database has a 10 GB per-object storage limit. A higher-volume media service should use R2 and explicit asynchronous media access.

## Build and deploy

Requirements: Node 24.15+, pnpm 10, a Cloudflare login authorized for Workers and the `printine.dev` zone.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
node --test tests/cloudflare-database.test.mjs
pnpm build:cloudflare
pnpm exec wrangler deploy --dry-run
pnpm exec wrangler deploy
```

Build in an isolated copy while `next dev` is running: OpenNext builds into `.next`. Do not overwrite the live development build. `pnpm preview:cloudflare` runs the built Worker locally on port 3030.

Deployment does not import local SQLite data, users, sessions, orders, uploads or Printine credentials. Cloudflare bindings and database identity are declared in `wrangler.jsonc`; keep the Durable Object name, class migration and binding stable across redeployments. Do not delete the namespace or change `demo-v1` to reset a release. Cloudflare's Durable Object point-in-time recovery is available for storage recovery.

## Secrets and first owner

Set a dedicated random 32-byte `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` as a Worker secret before connecting Printine. Retain it privately for recovery; never rotate it without re-encrypting saved credentials. Worker secrets can be uploaded with `wrangler deploy --secrets-file <private-json-file>` and must not be committed.

For a fresh cloud database, set a temporary random `PRINTINE_BOOTSTRAP_TOKEN` secret. Send a JSON POST to `/api/admin/bootstrap` with `Authorization: Bearer <token>`, `x-printine-request: 1`, the matching `Origin`, and `{email,name,password}`. Save the generated owner credentials privately before submitting. The endpoint creates one owner only, refuses installation when any admin exists, and cannot reset passwords. Remove the bootstrap secret immediately after successful setup. Without that secret the endpoint returns 404.

Log in at `/admin/login`. Change the temporary password in Profile. Existing account/session authorization applies to all admin APIs; anonymous `/api/admin/orders/summary` requests return 401.

## Printine connection

The cloud deployment uses the public unified Gateway `https://api.printine.dev`. Local development may continue to use `http://127.0.0.1:18794` through its local environment file. Connect a Sandbox App in **Settings → Printine Developer Center**; local App keys and fulfillment bindings are not copied automatically. Orders still use the existing Sandbox submission flow and do not collect storefront payment.

Create the Sandbox order webhook in Developer Center with `https://demo.printine.dev/api/printine/webhook`; save its signing secret in the store's Webhooks settings. Verify delivery using the webhook log screen and a Developer Center test event.

## Release verification

Verify the canonical domain after activation, not only the build or workers.dev URL. Check the homepage, shop, checkout, shipping destinations, anonymous admin rejection and authenticated dashboard/settings. Before release, run a local Worker checkout with an idempotent retry and a file larger than 2 MB, then restart the Worker to verify order/session/file persistence. Record the Cloudflare Version ID with the release result.
