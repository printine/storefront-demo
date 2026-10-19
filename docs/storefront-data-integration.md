# Storefront catalog data

The home page and `/shop` read the same SQLite product, category, and collection records edited in Admin through `publishedStorefrontProducts()`. A product card requires local `published` status and priced active variants. Connected products must match the locally connected App/environment; Manual products need no Printine connection. Listing requests do not call Printine. Details, source media, customization and checkout validate remote availability when needed. A source withdrawn remotely can remain a card until the merchant updates or unpublishes it, but it cannot pass those live checks. Cards link to `/products/printine/{slug}`. Drafts never appear publicly; Admin Preview remains available for them.

The shop's category filter uses saved category assignments and includes descendants among active categories. Collections use their own saved product assignments. Category, collection, customization mode, price, and sort filters apply to one product list. The home page uses active top-level categories, active collections with visible products, and the first four visible products. The product detail page shows the merchant's active categories, collections, and saved tags. When no products are published, visitors see an empty state instead of fixture products.

## Local data check · 2026-10-03

The local `data/printine.sqlite` contains the user's existing model and manual records, plus three separately seeded Manual products: Everyday Canvas Tote, Stoneware Coffee Mug, and Daily Notebook. The seed creates published products with USD prices, SKUs, and category/collection assignments. Run `pnpm seed:manual` to populate an empty local database; repeat runs leave existing rows and merchant edits untouched. The data file is local and is not a production deployment.

To see a real card in the storefront: set a USD price on each active variant, save its category and collection assignments, and publish the product. For a Printine source, its original App/environment must still match the local connection; source access and version are rechecked when opening or buying the product. An uploaded product image makes the card independent of the remote fallback image.

## Remaining work

- The Admin taxonomy picker and initial seed still include the five static showcase products. Their links make Admin product counts look larger than the number of storefront-visible products. Remove those fixture links and picker entries when retiring the old cart demo.
- Published Manual product detail pages support variant selection and add-to-bag. The cart and checkout read current `store_products` variant prices from the server; the server validates the shipping quote and saves a no-payment demo order in `demo_orders`. The order appears in Admin → Orders under **Saved shop orders**. The legacy fixture product pages remain directly reachable, but their cart lines are unavailable at this checkout. Model and design-work detail pages remain read-only until the POD editor and fulfillment contracts are ready.
- Live inventory, payment, tax/duty calculation, Printine order submission, and fulfillment are not connected.
- Category records have no description field. Collection descriptions exist in SQLite but are not yet shown as dedicated storefront landing pages. Category and collection images are optional; none are uploaded in the current local database.
- The current product image fallback depends on the Printine source image endpoint. Model and design product media, options, and customization flows need review with their respective integration owners before a sellable checkout is enabled.
