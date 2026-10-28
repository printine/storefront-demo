# Print on Demand Demo — Printine

[Try the online POD demo](https://demo.printine.dev) · [SEO and public-source setup](docs/seo.md)

Canvas & Co. is a sample print-on-demand storefront with its store admin integrated at `/admin`. It is built with **Next.js 16, React 19, TypeScript and Node.js**. App connection, persistent catalog, Full Custom/Easy Customize editing and Sandbox fulfillment are implemented. Checkout saves locally; background jobs archive its frozen designs and submit Printine orders for explicit merchant payment. See [checkout and payments](docs/order-checkout-and-payments.md) for the current contract and release evidence, and [Sandbox fulfillment](docs/sandbox-fulfillment.md) for account reads and signed status callbacks. Live production orders remain future work.

## Run locally

Requirements: **Node.js 24.15+** and pnpm 10.

```bash
pnpm install
pnpm admin:init
pnpm dev
```

`admin:init` creates the first owner account in `data/printine.sqlite` and prints a random temporary password once. Sign in at [http://localhost:3020/admin/login](http://localhost:3020/admin/login), then change the password in **Profile**. The default owner email is `owner@canvas.local`. Do not commit the generated database or temporary password.

An optional [read-only admin demo](docs/admin-readonly-demo.md) lets visitors explore the current store with customer/order privacy projections and server-enforced write restrictions. It is disabled by default in forks and does not require sharing staff credentials.

The storefront is at [http://localhost:3020](http://localhost:3020). Register at `/account` to create a real customer record; the customer will appear in **Admin → Customers**. Admin users can be created by an owner in **Admin → Users**.

For password recovery, database location, roles, API routes, and deployment limits, read [docs/local-data-and-auth.md](docs/local-data-and-auth.md).
For the Workers deployment at `demo.printine.dev`, persistent Cloudflare storage and first-owner setup, read [docs/cloudflare-deployment.md](docs/cloudflare-deployment.md).
For storefront performance, the display-cache boundary and repeatable browser checks, read [docs/performance.md](docs/performance.md).
For Full Custom placement colors, the SDK patch and saved-angle cache boundary, read [docs/full-custom-placement-colors.md](docs/full-custom-placement-colors.md).
For categories, collections, product assignments, and their current demo boundary, read [docs/catalog-management.md](docs/catalog-management.md).
For delivery zones, available countries, shipping prices, and checkout quotes, read [docs/shipping-and-delivery-design.md](docs/shipping-and-delivery-design.md).
For the unified product table, three creation paths, SKU/price rules, migration, and admin API, read [docs/product-data-model.md](docs/product-data-model.md).
For the implemented Developer Center API key and product catalog flow, plus later integration boundaries, read [docs/printine-developer-center-integration.md](docs/printine-developer-center-integration.md).

The public product list now supports database pagination and combined category/collection/type/search/price/sort filters; see [the product-list API contract](docs/store-products-api.md). Bare `/api/store/cart-products` requests retain their existing full-list response for current cart consumers.

Native App authentication now supports access/refresh tokens alongside browser cookies; see [the App authentication contract](docs/app-auth.md). The [editor asset proxy](docs/pod-editor-assets-proxy.md) also verifies native Bearer tokens while retaining draft ownership and browser/guest cookie checks.

## What is persisted

| Feature | Current storage |
| --- | --- |
| Admin users, password hashes, login sessions | SQLite on the server |
| Storefront customers, password hashes, login sessions | Same SQLite database |
| Customer shipping addresses and default address | Same SQLite database, scoped to each account |
| Admin Profile changes and password changes | SQLite on the server |
| Categories, collections, images, visibility, and product assignments | SQLite on the server |
| Shipping zones, country coverage, delivery methods, and short-lived quotes | SQLite on the server |
| Printine App connection (encrypted key), unified products, variants, SKU and merchant prices | SQLite on the server |
| Manual product checkout and test orders | SQLite on the server; signed-in carts sync across devices, guest carts stay browser local and merge on sign-in |
| POD checkout preparation and dispatch | Atomic local order, preview, private temporary design/original copies and durable jobs; temporary copies are removed after verified Printine acceptance and archival |
| Original showcase product pages | Static fixtures |

Demo orders are saved in SQLite and shown in Account → Orders and Admin → Orders. Checkouts made while signed in are linked to the customer account. Earlier guest orders can be linked with their order number and guest access token; matching email alone does not grant access. The Printine Gateway catalog connects in **Admin → Settings** with an App key. Admin products use one persistent catalog with Model, design-work and manual creation paths. New POD orders submit to Printine asynchronously in Sandbox manual-funding mode: an owner/admin reviews the quote and explicitly pays one order or a batch from the Sandbox test balance. Existing automatic-funding orders keep their original mode. Customer checkout remains a demo and takes no buyer payment; Live charges and live production orders are not enabled. Orders APIs expose metadata, previews and status, with source designs archived privately by Printine. Storefront information and policy pages are sample copy and need store-specific review before launch.

Account holders can manage shipping addresses under **Account → Addresses**. They can add, edit, delete and choose a default address; checkout loads it automatically. Addresses previously stored only in browser local storage are not automatically assigned to an account, because that browser data was not tied to an authenticated customer.

Owners and admins can publish shipping rules under **Admin → Settings → Shipping and delivery**. Checkout offers only enabled countries, calculates prices on the server, and revalidates the selected quote before saving a demo order. No payment is taken; quote validation alone does not make this a production transaction.

Signed-in customers can also update their profile and change their password under **Account → Account settings**. A password change checks the current password and signs out all sessions for that customer.

## Settings

Settings has separate sections for **Printine Developer Center**, **Shipping and delivery**, **Webhooks**, and **Webhook logs**. Signed test receipts, verification results and order-event diagnostics appear in the [webhook receipt log guide](docs/webhooks.md).

## Content management

**Content → Pages** creates and publishes information pages, with rich text, scheduling, previews, SEO, and menu destinations ([guide](docs/pages.md)). **Content → Menus** controls storefront navigation ([guide](docs/menus.md)). **Content → Files** manages the shared merchant media library, uploads, previews, file links, and image alt text ([guide](docs/files.md)).

## Scripts

```bash
pnpm dev        # localhost:3020
pnpm build
pnpm start      # Node production server, localhost:3020
pnpm lint
pnpm typecheck
pnpm admin:init # create the first owner
pnpm seed:manual # add three idempotent Manual product examples to local SQLite
pnpm smoke:printine # build and run an isolated fake-Gateway integration check
```

See [docs/storefront-api.md](docs/storefront-api.md) for the proposed future commerce API. The demo guest order lookup accepts `P100129` / `gst_demo_p100129`.
