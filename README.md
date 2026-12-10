# Canvas & Co. — Print on Demand Storefront Demo

Canvas & Co. is a sample print-on-demand (POD) storefront built on the [Printine](https://printine.dev) Gateway. It shows how a store can list Printine products, let shoppers personalize them in an embedded design editor, and send the resulting orders to Printine for Sandbox fulfillment. The store admin is part of the same app at `/admin`.

Built with **Next.js 16, React 19, TypeScript and Node.js**, with SQLite for local persistence and an optional Cloudflare Workers deployment.

## Screenshots

### Home page

![Canvas & Co. home page](docs/images/home.jpg)

### Product detail page

![Product detail page for a Full Custom backpack](docs/images/product-detail.jpg)

### Design editor

![Full Custom design editor with print areas and live preview](docs/images/design-editor.jpg)

## Features

- **Storefront**: home, shop with paginated category, collection, type, search, price and sort filters, product detail pages with media galleries, cart, checkout, order tracking and customer accounts.
- **Three ways to sell**:
  - **Full Custom**: shoppers design every print area of a Printine model in the embedded editor, with a live product preview.
  - **Easy Customize**: shoppers replace preset images or text in a design the merchant prepared.
  - **Ready to buy**: fixed designs and manual products.
- **Customer accounts**: registration, profile and password changes, saved shipping addresses with a default, carts that sync across devices, order history and account deletion.
- **Store admin**: products (Model, design-work and manual creation paths), categories and collections, orders, customers, staff users and roles, shipping, webhooks, and Printine Developer Center connection.
- **Content management**: rich-text pages with scheduling and SEO, storefront menus, and a shared media library.
- **Native app support**: access/refresh token authentication and an app return flow for checkout.

Live charges and live production orders are not enabled. Storefront information and policy pages are sample copy; review them before using this code for a real store.

## Getting started

Requirements: **Node.js 24.15+** and **pnpm 10**.

```bash
pnpm install
cp .env.example .env   # optional; the defaults work locally
pnpm admin:init
pnpm dev
```

`pnpm admin:init` creates the first owner account in `data/printine.sqlite` and prints a random temporary password once. The default owner email is `owner@canvas.local`.

- Storefront: [http://localhost:3020](http://localhost:3020)
- Admin: [http://localhost:3020/admin/login](http://localhost:3020/admin/login). After signing in, change the temporary password in **Profile**.

Then connect a catalog:

1. Create an App key in the Printine Developer Center.
2. Paste it in **Admin → Settings → Printine Developer Center**. The key is stored encrypted.
3. Add products in **Admin → Products** and publish them to the storefront.

To try the storefront without a Printine connection, run `pnpm seed:manual` to add three example manual products.

Do not commit `.env`, the `data/` directory, the generated database or the temporary password.

### Environment variables

All are optional for local development. See [`.env.example`](.env.example) for the full list.

| Variable | Purpose |
| --- | --- |
| `PRINTINE_DB_PATH` | SQLite database location (default `data/printine.sqlite`) |
| `PRINTINE_ADMIN_EMAIL`, `PRINTINE_ADMIN_NAME` | First owner account created by `admin:init` |
| `PRINTINE_API_BASE_URL` | Printine Gateway origin |
| `PRINTINE_CREDENTIAL_ENCRYPTION_KEY` | Encrypts stored App and Stripe keys. Recommended for production; back it up with the database |
| `NEXT_PUBLIC_SITE_URL` | Canonical origin for SEO. Set it to your own domain |
| `NEXT_PUBLIC_SOURCE_CODE_URL` | Source code link shown on the storefront |
| `STORE_PUBLIC_ORIGIN` | Exact public shop origin checked by the editor asset proxy |
| `PRINTINE_ADMIN_DEMO_ENABLED` | Enables the [read-only admin demo](docs/admin-readonly-demo.md) (off by default) |

## Scripts

```bash
pnpm dev                # development server on localhost:3020
pnpm build              # production build
pnpm start              # Node production server on localhost:3020
pnpm lint
pnpm typecheck
node --test tests/*.test.mjs
pnpm admin:init         # create the first owner
pnpm seed:manual        # add three idempotent manual product examples to local SQLite
pnpm smoke:printine     # build and run an isolated fake-Gateway integration check
pnpm preview:cloudflare # build for Cloudflare Workers and run locally on port 3030
pnpm deploy:cloudflare  # build and deploy to Cloudflare Workers
```

## Project structure

```text
app/(store)/      Storefront pages: home, shop, products, cart, checkout, account
app/(designer)/   Full Custom design editor
app/(admin)/      Store admin
app/api/          Storefront, admin, app, Stripe and Printine routes
components/       Shared React components
lib/              Data access, Printine client, auth, checkout and fulfillment logic
db/               SQLite schema
cloudflare/       Cloudflare Workers / Durable Object integration
scripts/          Setup, seed and smoke-test scripts
tests/            Node test suite
docs/             Design notes and API contracts
```

## Data storage

| Data | Storage |
| --- | --- |
| Admin users, customers, password hashes and sessions | SQLite on the server |
| Customer profiles and shipping addresses | SQLite, scoped to each account |
| Categories, collections, images, visibility and product assignments | SQLite |
| Shipping zones, country coverage, delivery methods and short-lived quotes | SQLite |
| Printine App connection (encrypted key), products, variants, SKUs and prices | SQLite |
| Orders | SQLite. Signed-in carts sync across devices; guest carts stay in the browser and merge on sign-in |
| POD checkout preparation and dispatch | Atomic local order, preview, private temporary design copies and durable jobs. Temporary copies are removed after Printine accepts and archives the order |
| Original showcase product pages | Static fixtures |

Orders appear in **Account → Orders** and **Admin → Orders**. Orders placed while signed in are linked to the customer account. Guest orders can be linked later with their order number and guest access token; a matching email alone does not grant access. The demo guest order lookup accepts `P100129` / `gst_demo_p100129`.

## Deployment

- **Node.js**: `pnpm build && pnpm start`, with the SQLite file on persistent storage.
- **Cloudflare Workers**: runs on Workers with a Durable Object as the SQLite owner. See [Cloudflare deployment](docs/cloudflare-deployment.md) for storage, secrets and first-owner setup.

Before deploying your own copy, set `NEXT_PUBLIC_SITE_URL`, `STORE_PUBLIC_ORIGIN` and `PRINTINE_CREDENTIAL_ENCRYPTION_KEY`, and review [SEO and public-source setup](docs/seo.md).

## Documentation

**Setup and operations**
- [Local data and authentication](docs/local-data-and-auth.md): password recovery, database location, roles, API routes and deployment limits
- [Cloudflare deployment](docs/cloudflare-deployment.md)
- [Read-only admin demo](docs/admin-readonly-demo.md)
- [Performance](docs/performance.md)
- [SEO and public-source setup](docs/seo.md)

**Catalog and products**
- [Product data model](docs/product-data-model.md): unified product table, three creation paths, SKU and price rules
- [Catalog management](docs/catalog-management.md): categories, collections and product assignments
- [Store products API](docs/store-products-api.md): pagination and filters
- [Printine Developer Center integration](docs/printine-developer-center-integration.md)
- [Full Custom placement colors](docs/full-custom-placement-colors.md)
- [Editor asset proxy](docs/pod-editor-assets-proxy.md)

**Checkout and fulfillment**
- [Checkout and payments](docs/order-checkout-and-payments.md)
- [Shipping and delivery](docs/shipping-and-delivery-design.md)
- [Sandbox fulfillment](docs/sandbox-fulfillment.md)
- [Webhooks](docs/webhooks.md)

**Apps and content**
- [App authentication](docs/app-auth.md)
- [Pages](docs/pages.md), [Menus](docs/menus.md) and [Files](docs/files.md)
- [Proposed storefront API](docs/storefront-api.md)

## License

Released under the [MIT License](LICENSE).

### Phase 2B candidate

The [checkout and payment guide](docs/order-checkout-and-payments.md#phase-2b-designed-products--local-candidate) describes designed product import, lifecycle synchronization and pre-acceptance production archives. Worktree verification uses local and Sandbox services separately. The SDK remains pinned to the Storefront's existing 0.1.19.
