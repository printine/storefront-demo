# One checkout, multiple fulfillment orders

Status: one checkout persists child fulfillment orders and line allocations. As of 2026-10-05, Printine Sandbox children also receive multiple package shipments and per-line split quantities from Fulfillment Center. Splitting assigned work into a second fulfillment order and shop-managed partial-quantity shipments remain design targets.

## Decision

Keep one customer-facing **shop order** and one checkout/payment total. Route its immutable order lines and quantities into one or more internal **fulfillment orders**. A fulfillment order is the work assigned to a fulfillment service and location for one delivery group. It is not another sale, payment, or customer order. A fulfillment order can later be split by line and quantity when packages, inventory, or production schedules differ.

This follows Shopify's distinction between `Order`, `FulfillmentOrder`, `FulfillmentOrderLineItem`, and `Fulfillment`: an order owns the purchase; a fulfillment order owns assigned work; a fulfillment records an actual shipment and its tracking. Shopify can route one order to multiple locations and send separate fulfillment requests to services. Sources: [Shopify order management objects](https://shopify.dev/docs/apps/build/orders-fulfillment/order-management-apps), [location routing](https://help.shopify.com/en/manual/fulfillment/setup/locations/fulfillment), [partial fulfillment](https://help.shopify.com/en/manual/fulfillment/fulfilling-orders/single-fulfillment).

## Routing rule for this store

For the current catalog, a manual product routes to the shop's own fulfillment service. A Full Custom product routes to Printine using the frozen App ID, environment, model version, remote variant and saved design revision. The implemented routing key separates the shop from Printine App/environment. Location and delivery-group routing are future extensions. Product vendor and fulfillment service must be separate fields: two brands can share a warehouse, while one vendor can use multiple warehouses. Minimize unnecessary packages when routing permits, but never combine lines assigned to different services just because they share a checkout.

Example: a customer buys three Full Custom hats and one canvas tote. The customer sees one order number and one total. The admin sees a Printine fulfillment order for three hats and a shop fulfillment order for one tote. Each has its own status, holds, shipment/tracking, timeline, and retry path. Only the Printine child is sent through the API Gateway. Marking the tote shipped must not mark the hats shipped.

## Persisted now

- `demo_orders` remains the single customer purchase and payment total. The immutable purchased item snapshots remain in `items_json`.
- `demo_fulfillment_orders` stores one shop group and one Printine group for each App/environment in the purchase, as applicable. `demo_fulfillment_order_lines` stores each original item index and the quantity assigned to that child. Each purchased line is allocated once at checkout.
- The Printine request links to its child and has a stable child `external_order_id`. The frozen payload and idempotency key survive remote failure and retry. Existing remote requests are linked to their backfilled children without replacing their external references.
- Manual holds, tracking and status actions target only the shop child. Printine child status comes from its provider request/receipt. The parent status is derived from all children; shipped shop goods do not mark Printine goods shipped. The admin and customer order pages show the separate groups.
- Existing orders are backfilled. A historic mixed order with an order-wide shipped state is marked for staff review, because that flag cannot establish which supplier shipped which item.

Checkout currently supports one connected Printine App/environment. Different Printine Apps in one cart are rejected clearly before the order is saved. A child contains all lines for its provider route. Fulfillment Center can now ship subsets of those quantities in separate parcels, with separate carriers and tracking, without creating another child or submission. The demo still does not charge real payment or submit production orders outside the Sandbox flow.

## Long-term contract

- `order_items`: stable IDs and immutable purchase snapshots, including unit price, currency and ordered quantity. The current `demo_orders.items_json` array index is the present identity and should not remain the long-term public identity.
- `fulfillment_orders`: ID, parent order ID, service/assigned location, delivery group, recipient snapshot, state, timestamps, and revision. There may be more than one child for the same service if a shipment is split later.
- `fulfillment_order_lines`: fulfillment order ID, order item ID, assigned quantity, fulfilled quantity. The sum of active assignments for one purchased line must never exceed its ordered quantity; a line cannot be requested from two suppliers concurrently.
- `fulfillment_requests`: immutable provider payload, provider App/environment, child ID, idempotency key, request/acceptance/error state, remote ID and version. The existing `printine_order_requests` still has an order-level App/environment uniqueness key. This must move to a child-level key before multiple Printine packages for the same App can be submitted without changing saved payloads or keys on retry.
- `fulfillments` and `fulfillment_tracking`: actual shipments with the quantities shipped and zero or more carrier/tracking entries. Tracking belongs to its child shipment, not to the whole purchase.
- `fulfillment_events` and holds: reference the child fulfillment order; the parent order timeline may display the combined event stream with clear service labels.

Creation of the parent, purchased lines, routing assignments, frozen previews and outgoing request records must commit atomically. Each child then submits independently. A failed Printine request leaves the parent and unrelated child intact; retry uses that child's original payload and key. The parent is **partially fulfilled** when only some children have shipped. It is fulfilled/delivered only after every required child reaches that state. A hold or exception on one child must identify that child rather than overwrite all others.

## External Printine boundary

The runtime path is shop backend → Printine API Gateway → Fulfillment Center. Developer Center owns App credentials, Sandbox binding and webhook configuration. A Printine fulfillment order maps to one external Printine order; use a stable child reference for `external_order_id` (currently 1–100 characters), not the parent order number when multiple children can be sent to the same App. Fulfillment Center treats `(App, environment, external_order_id)` and the per-child idempotency key as uniqueness boundaries. Matching Webhooks are delivered for the App/environment, with no parent-order routing field; match each callback by App, environment, external child reference and remote order ID, then compare that child's own version. Keep the customer-facing order number on the parent. Do not send manual shop lines to Printine. The current Printine order contract accepts 1–10 lines per remote order, supports one order-level carrier/tracking pair, and has no public cancel, recipient-edit, split or partial-shipment mutation. Therefore, child routing and quantities must be frozen before submission; do not attempt local-only cancellation or address changes after acceptance. Support for multiple packages from one Printine child would require an upstream contract extension. An App/environment has one active Sandbox fulfillment-account binding; a new API key does not create a separate supplier route.

## Checkout and shipping

The current demo checkout creates one cart-wide shipping quote. That is a single charge, not evidence that all goods ship in one package. Before charging real shipping, calculate eligible delivery options and charges for each delivery group, then present a transparent combined total at checkout. Shopify can show separate shipment choices while keeping one checkout, and combines rates according to shipping profiles and option rules: [split shipping](https://help.shopify.com/en/manual/checkout-settings/split-shipping), [combined rates](https://help.shopify.com/en/manual/fulfillment/setup/shipping-profiles/combined-shipping-rates). Do not arbitrarily divide the existing flat quote between children or double-charge it.

## UI and migration

The admin order page now places one card per fulfillment order, listing only its assigned items and quantities, provider status and available actions. The order list shows a derived overall state and child count. Bulk manual fulfillment actions target only the shop child; tags and notes remain on the parent. The customer keeps one order history entry with group-specific progress and tracking.

Backfill existing orders without altering purchase totals or already frozen Printine requests: create shop children for manual lines and Printine children for Full Custom lines, link the existing receipt to the matching child, and retain historic events. An old order-level “fulfilled” flag on a mixed order does not prove which lines shipped; flag it for staff review rather than silently treating every child as shipped. The isolated checkout smoke covers mixed carts, child allocations, independent shop fulfillment, derived partial status, remote failure/retry, frozen address and atomic rejection of an oversized preview. Additional Fulfillment tests cover Printine partial quantities, multiple carriers/packages, actual signed callbacks, independent delivery and stale versions. Creating multiple fulfillment orders for one provider still requires the assignment schema work described above.

Ready to Buy and Easy Customize need a real immutable supplier design/variant contract before they can enter Printine routing. Until then, only Full Custom can create a Printine child.
