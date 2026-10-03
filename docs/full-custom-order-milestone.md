# Full Custom order milestone and service ownership

**Scope, 2026-10-03:** The immediate goal is for a customer to finish a Full Custom design, add that specific design to the bag, complete the shop checkout, and see a saved order confirmation. This is a shop order milestone. Payment collection, submission to Printine fulfillment, and the developer order API are separate later milestones.

## Customer path for this milestone

1. **Done** saves a new revision of the current customer's or guest's existing Full Custom draft. The saved design and its final effect image appear on the customization page; a blank Model image must not replace a saved design's image.
2. **Add to bag** carries the saved draft ID and revision, product and variant, quantity, and final preview reference. Completing a later revision of this draft updates its existing bag line.
3. **Checkout** rechecks the published product, active priced variant, draft ownership, pinned Model/version, price, shipping quote, and preview. The server creates an idempotent shop order and freezes each line's design and final preview at the accepted revision. Later edits to the customer's draft cannot change an existing order.
4. **Order confirmation** reads that frozen order. The shop retains the customer's contact, delivery address, selected shipping method, item prices, currency, totals, and item previews under its existing guest-token or account access rules.

At minimum, each Full Custom order line needs the shop product/variant IDs, SKU/title, quantity, unit price and currency; `full_custom` mode; the source App and environment, Model ID/version and source variant ID; the draft ID/revision for traceability; an immutable design snapshot or versioned private asset reference; and an immutable final preview reference. The server derives these values from its trusted product and draft records. It must not trust design JSON, price, preview URL, or ownership supplied by the browser at checkout. A preview reference must remain usable after the guest cookie expires or the draft changes; the present owner-scoped `/api/store/customization-images/:id` URL is not a durable order asset.

The current `demo_orders` checkout saves a local order and copies the approved preview bytes into order-owned storage, so later catalog or draft deletion cannot erase the order image. It makes no charge or fulfillment request. A successful response proves only that the shop recorded the order. The preview is browser-composited and uploaded by the draft owner; it is not a trusted production render. The UI must keep the payment and fulfillment distinction clear until a payment provider, verified payment state, and the fulfillment handoff exist. A failed later handoff must not erase a previously accepted customer order; it needs its own retry and reconciliation state.

An idempotency key is bound to the checkout cart, quote, email, and address. Retrying that same request returns its original order; reusing the key with changed details is rejected so a shopper cannot mistake an older order for the new purchase.

## Ownership after the shop milestone

| Owner | Responsibility |
| --- | --- |
| Shop storefront | Customer draft, bag, checkout, customer-facing order and immutable design/price/preview snapshot. Holds the shop's customer identity and guest access token. |
| API Gateway | Future public `GET/POST /v1/orders` data-plane entry, App/environment identity, scopes, idempotency and private service routing. The Developer Center is the control plane for Apps, keys, permissions and documentation; it is not the runtime order router. |
| Private order service | Future developer order contract and durable order ingestion. Map a shop order to a stable external order ID, reject duplicate submissions, expose authorized order status and final image preview, and keep original design/source assets private. |
| Fulfillment Center | Central operations system for orders from every developer, staff assignment, production and fulfillment state, supplier integration and internal events. Its separate staff console and DSFulfill integration are not part of this shop checkout milestone. |

The developer-facing order response may include an authorized **final effect image preview**. It must not include a source artwork file URL, editable `design_data`, private image-library URL, production file, or an original-design download endpoint. A browser can save an image it can display; the restriction here is specifically on exposing the original editable design or source file. Access to preview images should be scoped to the owning App/order and should not require the shop customer's cookie. The Fulfillment Center may retain private references needed for production without placing them in developer responses.

The Gateway already recognizes `/v1/orders` and applies `orders:read` or `orders:write`, but its `ORDER_SERVICE` binding is not deployed, so that route currently returns `503 UPSTREAM_NOT_CONFIGURED`. The Fulfillment Center schema already has `orders`, `order_items`, `customization_context`, `design_reference`, and `final_preview_reference`; its current `/api/orders` routes are staff reads and operations, not a developer ingestion contract. Do not bypass the Gateway by putting developer API traffic through Developer Center or the staff console.

## Explicit later work

- Choose durable storage and an authorized preview delivery path for final effect images and production artwork. Keep previews separate from original/editable artwork. Retain source artwork needed for fulfillment: the present guest image-library retention policy can purge uploads after 31 days, even if an order's final preview remains available.
- Generate or verify production previews from trusted design inputs before using them as fulfillment proof; a buyer-uploaded image is only a shop preview in this milestone.
- Define the private order-service request, App ownership checks, stable shop-order ID, idempotency, submission/retry behavior and status reconciliation. Then implement and document the public `/v1/orders` contract through the Gateway.
- Connect verified payment state and decide when a paid shop order is eligible for fulfillment submission. Replace demo-only wording only after that boundary is real.
- Build the Fulfillment Center ingestion path and operations workflow for all developers. Internal fulfillment events flow back to the Developer Platform; that platform owns external developer webhook signing and delivery.

## Current code and contract evidence

- Shop draft and owner rules: `db/schema.sql` (`customization_drafts`, `customization_images`), `lib/server/customization-drafts.ts`, and `app/api/store/customizations/[id]/route.ts`.
- Shop checkout and demo order: `app/(store)/checkout/page.tsx`, `app/api/store/orders/route.ts`, `lib/server/demo-orders.ts`, and `lib/server/shipping.ts`.
- Current design limitations: [POD editor handoff](pod-editor-handoff.md) and [local data and authentication](local-data-and-auth.md).
- Gateway boundary: `printine-api-gateway/src/routing.ts`, `src/policy.ts`, and `README.md` in the sibling repository.
- Central operations boundary: `printine-fulfillment-center/AGENTS.md`, `migrations/0001_initial.sql`, `worker/index.ts`, and `docs/ARCHITECTURE.md` in the sibling repository.
