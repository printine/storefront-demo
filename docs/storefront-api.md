# Storefront public API (`/api/v1`)

Catalog and commerce still use demo data in the browser. This page proposes **future** versioned Worker contracts under `/api/v1`; these routes are not implemented. Admin and storefront account routes that work today are documented in [local-data-and-auth.md](local-data-and-auth.md).

## Catalog

- `GET /products`
- `GET /products/{slug}`
- `GET /categories`
- `GET /categories/{slug}`
- `GET /collections`
- `GET /collections/{slug}`

Product detail includes safe media/options/variants plus `personalization_modes`, Easy Customize template schema, and Printine model ids. Never return Printine secrets or fulfillment margin.

## Design sessions

- `POST /design-sessions`
- `GET /design-sessions/{id}`
- `PATCH /design-sessions/{id}`
- `POST /design-sessions/{id}/preview`
- `POST /design-sessions/{id}/complete`

Create with `{ product_id, variant_id, mode, template_id }`. Complete returns `design_reference`, `preview_url`, `status`.

## Cart

- `POST /carts`
- `GET /carts/{cart_token}`
- `POST /carts/{cart_token}/items`
- `PATCH /carts/{cart_token}/items/{item_id}`
- `DELETE /carts/{cart_token}/items/{item_id}`

Guest carts use an opaque unguessable token. Persist `design_reference` + preview snapshot, not the full editor payload.

## Checkout

- `POST /checkouts`
- `GET/PATCH /checkouts/{checkout_token}`
- `PUT /checkouts/{checkout_token}/shipping-address`
- `GET /checkouts/{checkout_token}/shipping-options`
- `PUT /checkouts/{checkout_token}/shipping-option`
- `POST /checkouts/{checkout_token}/complete`

Server recalculates price, discount, shipping, tax, and total. Completion is idempotent. Paid POD orders auto-submit to Printine; submission failure does not void the consumer order.

## Guest order

- `GET /orders/{order_no}?access_token=...`

Never return guest order data from order number alone.

## Account (future `/api/v1` shape; current account and address routes use `/api/store/account/*`)

- `POST /auth/register`
- `POST /auth/login`
- `POST /auth/logout`
- `POST /auth/forgot-password`
- `POST /auth/reset-password`
- `GET/PATCH /account`
- `GET /account/orders`
- `GET /account/orders/{order_no}`
- `GET/POST /account/addresses`
- `PATCH/DELETE /account/addresses/{id}`

## Extra tables (reuse Admin schema)

`carts`, `cart_items`, `design_sessions` as specified in the storefront requirements. Large uploads belong in R2, not D1.
