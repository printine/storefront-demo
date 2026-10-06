# Store menus

The admin **Content → Menus** area manages navigation. The list opens each menu’s editor. Create menus, choose resource links, reorder siblings by dragging (or keyboard / arrow buttons), and choose a parent to nest items. Menus support three levels and up to 100 items. Removing a parent also removes its children. Changes remain local to the editor until **Save menu**.

## Storefront locations

One menu can be assigned to each location: main navigation (desktop and mobile), footer, and customer account. Assigning another menu replaces the previous assignment atomically; the previous menu remains available in the list. **Not displayed** keeps a menu saved without showing it. Refresh an existing storefront tab after saving to load the new navigation.

The initial Main menu, Footer menu, and Customer account main menu preserve the shop’s previous navigation. They are seeded once, protected from deletion and handle changes, and their titles/items remain editable. Custom menus have unique handles and can be deleted after removing their display assignment. Fixed utility controls such as the bag count and sign out remain available.

## Links and persistence

Items contain a stable ID, label, destination kind/target, and child items. Products, categories, and collections use stable resource IDs; current slugs are resolved when rendering. Store/account/policy pages use fixed page identifiers. Custom links accept site paths, HTTP(S), mailto addresses, and `#` for headings. Unsafe schemes, credentials in URLs, controls, and ambiguous slash/backslash URLs are rejected.

Hidden/unpublished or deleted resource targets are omitted from the public navigation, including that item’s subtree. The admin shows unavailable destinations so they can be replaced. Resource navigation does not bypass a product page’s sellability checks.

SQLite `store_menus` stores menu trees as JSON, a revision, and the unique placement. A transaction saves the entire tree and its display assignment. Revision checks prevent a stale editor from overwriting another save or placement change. Defaults are seeded under the `store_menus_v1` marker in `catalog_meta`.

## API

- `GET /api/admin/menus`: list menus.
- `GET /api/admin/menus/resources`: available destination references (including hidden items for admin repair).
- `GET /api/admin/menus/:id`: read one menu.
- `POST /api/admin/menus`: create `{title, handle, placement, items}`.
- `PATCH /api/admin/menus/:id`: save the same fields plus current `revision`.
- `DELETE /api/admin/menus/:id`: `{confirmTitle, revision}`.

All endpoints require an active admin session. Mutations additionally require owner/admin access and the existing same-origin mutation guard. Staff can view menus. These APIs do not expose credentials or modify catalog data.

Design reference: [Shopify editing menus](https://help.shopify.com/en/manual/online-store/menus-and-links/editing-menus) and [nested menus](https://help.shopify.com/en/manual/online-store/menus-and-links/drop-down-menus). URL redirects are a separate feature.
