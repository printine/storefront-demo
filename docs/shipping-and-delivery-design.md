# Shipping and delivery

**Status: local demo implementation.** Shipping configuration, available countries, checkout quotes, and Manual product test orders are stored/calculated on the Node server. Payment and fulfillment are still demo flows. No Printine shipping API is connected.

## Set up and use

1. Sign in as an owner or admin and open **Admin → Settings → Shipping and delivery** (`/admin/settings/shipping`). Staff can view the rules but cannot publish changes.
2. Create a zone, choose its countries with the searchable selector, and add delivery methods. Each country can belong to only one zone. A zone needs at least one country and one enabled method before it can be active.
3. Set the customer price in USD, an optional order subtotal at which that method becomes free, a transit-day range, and a fulfillment code. The seeded US example has Standard $6 (free from $50) and Express $14; Canada has Standard $12 and Express $24. These are sample merchant prices, not Printine rates.
4. Publish changes. Removing a zone or method requires typing its exact name, followed by publishing the draft. A concurrent edit returns HTTP 409 and asks for a reload.
5. At checkout, the country selector lists only countries covered by an active zone with an enabled method. Changing cart or address fetches new server quotes and clears the previous method selection. The customer chooses a method; before the demo order is created, the selected quote is checked again.

![Shipping and delivery settings](shipping-settings-preview.png)

New and edited account addresses use ISO 3166-1 two-letter country codes. Existing address rows containing known English country names are normalized when edited or used at checkout. Unknown names must be reselected. State/province and postal fields are preserved in the quote fingerprint, so changing them invalidates a quote, but the current rates are **country-wide**; there are no state/province exceptions yet.

## Stored model and API

The SQLite schema is in [`db/schema.sql`](../db/schema.sql). `shipping_meta` holds a configuration version; `shipping_zones` and `shipping_zone_countries` hold enabled destinations; `shipping_options` holds the customer label, flat price, optional free threshold, transit estimate, and future fulfillment service code. `shipping_quotes` holds a short-lived quote tied to the config version, cart fingerprint, destination fingerprint, option, and price. Quotes expire after 15 minutes; any published rule change invalidates older quotes.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/admin/shipping` | Read full configuration, authenticated admin |
| `PUT /api/admin/shipping` | Publish full configuration, owner/admin; send its current `version` and the `x-printine-request: 1` header |
| `GET /api/store/shipping/destinations` | List enabled country codes and names |
| `POST /api/store/shipping/quotes` | Send `{ "cart": [{ "productId": "...", "variantId": "...", "quantity": 1 }], "destination": { "countryCode": "US", "state": "CA", "postal": "90001" } }`; returns USD subtotal and options with `quoteId`, price, and transit days |
| `POST /api/store/shipping/validate` | Send the same cart/destination plus `quoteId`; returns the recalculated subtotal, shipping, and total or HTTP 409 if stale |
| `POST /api/store/orders` | Saves a Manual product demo order after checking the cart and selected quote; returns the order number and guest access token |
| `GET /api/store/orders/{orderNo}?access_token=...` | Retrieves a saved demo order when its guest token matches; a linked signed-in customer can also use the URL without a token |
| `GET /api/store/account/orders` | Lists the signed-in customer's linked demo orders |
| `POST /api/store/account/orders` | Links an earlier guest order with its number and access token, provided the checkout email matches the account |
| `PATCH /api/admin/orders/{id}` | Authenticated admin updates a saved order's shipping address; totals and method remain as originally quoted |

POST requests send JSON and `x-printine-request: 1`. The server looks up published Manual products and active variant prices in `store_products` and `store_product_variants`; it does not accept a subtotal or shipping price from the browser. Quote validation checks expiry, config version, cart, destination, and current price. Model and design products cannot pass this checkout yet.

The order POST sends the same `cart` and a selected `quoteId`, plus `email`, an `address` with `firstName`, `lastName`, `address1`, `city`, `state`, `postal`, and ISO `country`, and client-generated UUID-based `idempotencyKey` (`idem_...`) and guest `accessToken` (`gst_...`). A retry with the same key and token returns the saved order. The database stores only a hash of the guest token. A signed-in checkout also records its customer ID. Guest order detail links retain the token; a linked customer can open an order without it. Old guest orders are never attached by email alone.

## Current boundary

The demo checkout saves item and USD total snapshots in the local SQLite `demo_orders` table, with an idempotency key and a hashed guest token. An authenticated admin can correct the shipping address after checkout. That edit is visible on the storefront order detail too, and records an update time, but it does not recalculate the saved shipping method or amount. Admin → Orders and the dashboard show these actual saved records. There is no payment authorization, tax/duty calculation, inventory check, email, or Printine fulfillment call. Do not treat the resulting order or quote as a payable production order. The local SQLite deployment still needs one writable persistent Node instance and a database backup, as described in [local-data-and-auth.md](local-data-and-auth.md).

`service_code` is reserved for Printine channel mapping; the seeded `demo-*` values have no provider meaning. The public [Printine shipping information](https://www.printine.com/shipping-information) says options vary by destination, but it does not establish a developer quote endpoint or channel-code contract. Before a live launch, confirm the developer-center API, product/service coverage, quote validity, and split-shipment handling, then connect payment and fulfillment to a production order transaction.

## Shopify reference and next steps

Shopify commonly organizes shipping as [profiles, zones, and rates](https://help.shopify.com/en/manual/fulfillment/setup/shipping-rates/setting-up-shipping-rates); destinations also need a corresponding [active market](https://help.shopify.com/en/manual/markets/getting-started/requirements-and-considerations). Shopify also describes newer [shipping options by market](https://help.shopify.com/en/manual/fulfillment/setup/shipping-options/understanding-shipping-options-by-market). This demo takes the small-store part of that model: one country belongs to one zone, each zone has several visible methods, and rates are flat or free above a subtotal threshold.

Next steps, once real commerce is in scope: add regional exceptions and product/shipment profiles; support provider-calculated rates, taxes/duties, and currency handling; persist server-side checkout/order snapshots; connect real payment and Printine submission. The storefront's promotional shipping copy should come from published rules if a globally accurate offer is needed.
