# Shipping and delivery

**Status: local demo implementation.** Shipping configuration, available countries, and checkout quotes are stored/calculated on the Node server. Orders, payment, and fulfillment are still demo flows. No Printine shipping API is connected.

## Set up and use

1. Sign in as an owner or admin and open **Admin → Settings → Shipping and delivery** (`/admin/settings/shipping`). Staff can view the rules but cannot publish changes.
2. Create a zone, choose its countries with the searchable selector, and add delivery methods. Each country can belong to only one zone. A zone needs at least one country and one enabled method before it can be active.
3. Set the customer price in USD, an optional order subtotal at which that method becomes free, a transit-day range, and a fulfillment code. The seeded US example has Standard $6 (free from $50) and Express $14; Canada has Standard $12 and Express $24. These are sample merchant prices, not Printine rates.
4. Publish changes. Removing a zone or method requires typing its exact name, followed by publishing the draft. A concurrent edit returns HTTP 409 and asks for a reload.
5. At checkout, the country selector lists only countries covered by an active zone with an enabled method. Changing cart or address fetches new server quotes. The customer chooses a method; before the demo order is created, the selected quote is checked again.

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

POST requests send JSON and `x-printine-request: 1`. The server looks up current catalog variant prices; it does not accept a subtotal or shipping price from the browser. Quote validation checks expiry, config version, cart, destination, and current price. The seeded catalog is still a code-defined demo catalog, so adding real products later requires changing that price lookup.

## Current boundary

The demo checkout records its order in browser local storage after quote validation. There is no server order transaction, payment authorization, tax/duty calculation, inventory check, or Printine fulfillment call. Do not treat the resulting order or quote as a payable production order. Shipping rules are stored in local SQLite, so deployment needs one writable persistent Node instance and a database backup, as described in [local-data-and-auth.md](local-data-and-auth.md).

`service_code` is reserved for Printine channel mapping; the seeded `demo-*` values have no provider meaning. The public [Printine shipping information](https://www.printine.com/shipping-information) says options vary by destination, but it does not establish a developer quote endpoint or channel-code contract. Before a live launch, confirm the developer-center API, product/service coverage, quote validity, and split-shipment handling; then validate and persist the selected service and total in a server order transaction before payment.

## Shopify reference and next steps

Shopify commonly organizes shipping as [profiles, zones, and rates](https://help.shopify.com/en/manual/fulfillment/setup/shipping-rates/setting-up-shipping-rates); destinations also need a corresponding [active market](https://help.shopify.com/en/manual/markets/getting-started/requirements-and-considerations). Shopify also describes newer [shipping options by market](https://help.shopify.com/en/manual/fulfillment/setup/shipping-options/understanding-shipping-options-by-market). This demo takes the small-store part of that model: one country belongs to one zone, each zone has several visible methods, and rates are flat or free above a subtotal threshold.

Next steps, once real commerce is in scope: add regional exceptions and product/shipment profiles; support provider-calculated rates, taxes/duties, and currency handling; persist server-side checkout/order snapshots; connect real payment and Printine submission. The storefront's promotional shipping copy should come from published rules if a globally accurate offer is needed.
