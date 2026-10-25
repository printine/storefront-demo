# Default product pricing

Pricing rules are merchant retail estimates. They are saved in the singleton `store_pricing_settings` row with optimistic version checks. No rules or exchange rate are assumed before an owner or admin saves them. The settings API is private in the public demo.

For each **new imported Model SKU**, the store uses the public `variants[].salePrice` in major units of `saleCurrency`, accepting complete CNY values only. The Gateway consumer contract (`printine-api-gateway/README.md`, Model catalog section) identifies this as the storefront's procurement cost. It may already include catalog markup. Mockup's private `costPrice` is not a storefront cost source and is never used.

The calculation is:

- Estimated CNY cost = public SKU cost + configured per-SKU reserves.
- CNY profit = max(estimated cost × markup percent, minimum absolute profit).
- Selling USD = (estimated CNY cost + CNY profit) / CNY per USD exchange rate.
- Round upward to a cent, half dollar, whole dollar, or price ending in .99.

The calculation uses exact decimal integer arithmetic until the final presentation values, retaining fractional CNY cents from markup. The saved retail value is integer USD cents. Invalid/negative/missing costs, unsupported currencies, and generated prices outside (0, USD 1,000,000] leave the price unset. Reserves represent only costs **not already included** in the public SKU cost; a merchant should use zero when a cost is included. Reserves are not added to actual fulfillment payment quotations.

## Design Work contract limitation

The current public Design Work distribution API supplies no designer-inclusive SKU cost. Its approved Model summary intentionally strips cost, price, royalty, and markup data. Current associated Model prices are reference data and cannot prove the final Design Work cost or designer fees. The import therefore retains the existing Default store SKU mapping, leaves its selling price unset, and shows an explicit warning to enter a confirmed USD price manually. It does not infer fees or invent production SKU bindings. This is covered by import tests.

New imports stay in draft and merchants can override every generated value. Reimporting an existing source, editing a product, replacing a Model, and upgrading a template do not apply these defaults to existing merchant prices. New variants introduced by the upgrade workflow retain its existing unpriced-draft behavior. Manual products, frozen order prices, Stripe Checkout, and fulfillment wallet payments are independent of these rules.

## Verification

`node --test tests/pricing.test.mjs tests/pricing-settings.test.mjs tests/pricing-imports.test.mjs` covers calculation precision and rounding, invalid inputs, per-SKU Model prices, missing/unsupported costs, incomplete Design Work fees and preserved bindings, manual overrides, versioned persistence and rollback, owner/admin and CSRF checks, and existing/template-upgrade price preservation.
