# Categories and collections

The admin pages at `/admin/categories` and `/admin/collections` store real records in the same SQLite file as accounts (`PRINTINE_DB_PATH`, default `data/printine.sqlite`). Changes survive browser and server restarts. The schema is in `db/schema.sql`.

On first database access after this feature is installed, the app seeds the existing Canvas & Co. demo taxonomy once. The `catalog_meta` marker prevents deleted or renamed seed records from reappearing. Existing account and address tables are preserved. The default categories include Apparel with T-Shirts and Hoodies as children. Initial product assignments come from the five storefront products in `lib/catalog.ts`.

## What the admin can do

- Owner and admin can add, edit, hide, and delete categories and collections. Staff can view them. Deletion requires entering the group's exact, case-sensitive name; the API checks it too.
- Each category has a unique URL slug, optional image and parent, visibility status, and directly assigned products. Open a row from `/admin/categories` to manage its full detail page at `/admin/categories/:id`, including the paginated direct-product gallery and searchable picker. Child categories are linked from the detail sidebar. The admin product count includes products in child categories. A category cannot be moved under itself or its descendants. Delete child categories or move them elsewhere before deleting a parent.
- Each collection has a unique URL slug, optional image and description, visibility status, and assigned products. Open a row from `/admin/collections` to edit its full detail page at `/admin/collections/:id`; the product gallery is paginated and the picker supports search and selected-only filtering. Collections are manually curated in this version; Shopify-style automatic rules are not stored or evaluated.
- Deleting a group removes its product assignments from that group; it does not delete products. Hiding a group removes it from storefront filters while keeping the database record and assignments.
- **Manage products** opens a separate searchable picker with pages and a **Selected only** view. The product editor has separate searchable category and collection selectors; it can create a new empty collection immediately, then assigns the product when the product is saved. The group editor loads product pages on demand instead of rendering the entire product catalog. The picker searches both persistent `store_products` rows and the five original storefront fixtures during the transition. The Admin → Products editor writes persistent product definitions, variants, SKU prices and assignments to SQLite. See [product-data-model.md](product-data-model.md).
- Owner and admin can drag the handle at the start of a category or collection row to change its order. Keyboard users can focus the handle, press Space, move with the arrow keys, and press Space again to drop. Changes save automatically to `sort_order` in SQLite and are reflected in storefront browsing order. The lists use the open-source [dnd-kit](https://github.com/clauderic/dnd-kit) sortable package (MIT license).

Images are uploaded as JPEG, PNG, or WebP files up to **3 MB**. The server verifies the file signature and stores the bytes in `catalog_images` in the same SQLite database. The browser receives an image ID and preview URL; categories and collections store only that ID. Replaced or deleted images are removed when no group references them. Uploads abandoned before saving are pruned after 24 hours on a later upload. The public image route sets the detected content type and `nosniff`; SVG and remote image URLs are not accepted. Backing up the database backs up these images too.

The storefront `/shop` reads active categories and collections from SQLite at request time and shows their images beside the filters. Category selection includes published store products assigned to that category or an active child category. Collection selection can be combined with category, store price, customization mode, and sort controls. Slugs are used in links: `/shop?category=t-shirts` and `/shop?collection=best-sellers`. Existing links using display names still resolve. Changing a slug changes its URL, so update any external links. The header shows three active top-level categories, prioritizing Apparel, Gifts, and Phone Cases. Home category tiles use the first four active top-level records and their uploaded images; active collections containing a visible published product can appear on the home page. The full active category and collection list appears on `/shop`. Home and shop product cards use the same published `store_products` rows and link to their read-only product detail pages. See [storefront-data-integration.md](storefront-data-integration.md) for the remaining demo boundaries.

## API

All responses are JSON. Errors use `{ "error": "..." }` and an appropriate HTTP status. Admin mutation requests require an admin session, `Content-Type: application/json`, and `x-printine-request: 1`. The `Origin` header, when present, must match the application origin. Product IDs must match either a persistent `store_products` row or one of the original storefront fixtures. Slugs contain lowercase ASCII letters, numbers, and hyphens.

| Route | Result / input |
| --- | --- |
| `GET /api/admin/categories` | All categories; products are queried separately |
| `GET /api/admin/categories/:id` | One category with saved product IDs and image |
| `POST /api/admin/categories` | `{ name, slug?, imageId?, parentId?, status?, productIds? }` |
| `PATCH /api/admin/categories/:id` | Any editable category fields |
| `DELETE /api/admin/categories/:id` | Body `{ "confirmName": "Exact Name" }`; deletes a leaf category |
| `GET /api/admin/collections` | All collections; products are queried separately |
| `GET /api/admin/collections/:id` | One collection with saved product IDs and image |
| `POST /api/admin/catalog-order` | `{ kind: "categories" \| "collections", ids: string[], previousIds: string[] }`; saves an exact full-list order |
| `POST /api/admin/collections` | `{ name, slug?, imageId?, description?, status?, productIds? }` |
| `PATCH /api/admin/collections/:id` | Any editable collection fields |
| `DELETE /api/admin/collections/:id` | Body `{ "confirmName": "Exact Name" }` |
| `POST /api/admin/catalog-products/search` | `{ q?, page?, pageSize?, selectedOnly?, selectedIds? }`; authenticated paginated picker; results include image URL, status, and nullable starting price |
| `POST /api/admin/catalog-images` | Multipart field `image`; returns `imageId` and `imageUrl` |
| `GET /api/store/catalog-images/:id` | Public image bytes |
| `GET /api/store/catalog` | Active categories and collections with product IDs |

`status` is `active` or `hidden`. `productIds` replaces the group's direct product assignments when provided. Omitting it on PATCH keeps current assignments. `imageId: null` removes an image. `parentId: null` makes a category top-level. The list responses include `productCount`, `productIds`, `imageId`, `imageUrl`, `sortOrder`, and IDs needed for editing. Delete requests need JSON and the mutation header.

## Current deployment boundary

SQLite needs a writable, persistent disk on a single Node server. Back up the database along with accounts, addresses, carts, and test orders. Product definitions, variant SKU prices and assignments persist in `store_products` and `store_product_variants`; Manual product test checkouts persist in `demo_orders`. Guest carts stay in the browser and merge into the account cart on sign-in. Signed-in carts persist in `customer_cart_items` and load on other devices. Inventory and live Printine orders are not implemented. Multiple server replicas would need a shared database adapter and credential storage.
