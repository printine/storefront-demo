# Product list pagination and filters API

`GET /api/store/products` is paginated by default. `GET /api/store/cart-products` uses the same pagination and filters when query parameters are passed. Both are public, read-only store endpoints and need no sign-in.

## Parameters

| Parameter | Default | Description |
| --- | --- | --- |
| `page` | `1` | Positive integer, maximum `100000`, starting at 1 |
| `pageSize` | `24` | Positive integer, range `1–100` |
| `q` | none | Up to 120 characters; substring match on title, slug or active SKU. `%` and `_` are treated as plain text |
| `category` | `All` | Category ID, slug or name; includes active descendant categories. Unknown or hidden categories return an empty list |
| `collection` | none | Collection ID, slug or name; unknown or hidden collections return an empty list |
| `type` | `all` | `all`, `standard`, `full_custom`, `easy_customize`, `ready_to_buy` |
| `min` | none | Minimum starting price in USD, up to two decimals, inclusive |
| `max` | none | Maximum starting price in USD, up to two decimals, inclusive |
| `sort` | `featured` | `featured`, `newest`, `price-asc`, `price-desc` |

All filters combine with AND. The price is the lowest price among active variants. A published product is listed only if it has at least one active variant and every active variant is priced. Manual products are included; POD products must belong to the currently connected App and environment. No Gateway request is made, and drafts, server identities, private designs and admin fields are never returned.

`featured` and `newest` both use the store's current order of most recently updated first. Ties on price are ordered by update time descending, then product ID descending, so paging order is deterministic for a static dataset. Filtering and counting happen before pagination. The database uses `LIMIT/OFFSET` and loads variants, images and related data only for products on the current page.

## Example

```http
GET /api/store/products?page=1&pageSize=24&category=cat_apparel&type=full_custom&min=10&max=50&sort=price-asc&q=shirt
```

```json
{
  "products": [
    {
      "id": "prd_example",
      "slug": "example-shirt",
      "title": "Example shirt",
      "imageUrl": "/api/store/printine-images/prd_example",
      "sourceKind": "model",
      "customizationMode": "full_custom",
      "priceCents": 2000,
      "activeVariantCount": 1,
      "variants": [{ "id": "var_example", "title": "One size", "priceCents": 2000 }]
    }
  ],
  "page": 1,
  "pageSize": 24,
  "total": 49,
  "totalPages": 3,
  "hasMore": true
}
```

`priceCents` and variant prices are in US cents; the `min`/`max` query parameters are in dollars. `total` is the number of products after filtering. With no results, `totalPages=0` and `hasMore=false`. A page past the last one returns the requested page number, an empty array and `hasMore=false`; it does not fall back to the previous page. When the category, keyword, price or sort changes, clients should clear the old list and start again from page 1; for infinite scroll, use `hasMore` to decide whether to continue. If products are updated, deleted or added between two requests, OFFSET page boundaries can shift; pull-to-refresh should request page 1 again.

Unknown or repeated parameters, invalid enum values, out-of-range or non-integer page numbers, prices that have more than two decimals or are non-numeric or negative, and a minimum greater than the maximum all return HTTP 400 with `{ "error": "..." }`. All responses use `Cache-Control: no-store`.

## Compatibility

- `/api/store/products` now returns 24 items per page by default. The App's Shop and home recommendations fetch products page by page through this endpoint.
- **`/api/store/cart-products` with no query parameters keeps the old full `{ products: [...] }` response and product rules**, so the existing Web cart and App bag product checks keep working. Any non-empty query string switches to the new paginated mode and strictly validates every parameter, for example `/api/store/cart-products?page=1&pageSize=24`.
- The App uses Shop pagination, server-side filters, pull-up loading and separate home recommendations. The Web Shop and Web cart do not consume pagination yet. The existing category and collection catalog endpoints are unchanged, and checkout still re-validates products and variants on the server.
- No new dependencies, no database schema changes.

## Verification

`node --test tests/product-list-api.test.mjs tests/storefront-products.test.mjs tests/storefront-performance.test.mjs` uses a separate in-memory SQLite database. It covers pagination, totals, sorting, combined filters, child categories, hidden catalogs, price precision, parameter errors, App/environment isolation, loading only the current page, and compatibility with the legacy cart call.
