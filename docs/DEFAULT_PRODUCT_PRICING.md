# Default product pricing

This storefront demo applies a merchant markup to the actual SKU price published by the Printine API. It does not reconstruct Printine's internal costs.

The four saved rules are percentage markup, minimum markup amount in CNY, CNY per USD exchange rate, and rounding. For each imported SKU:

- Selling CNY = API SKU price + max(API SKU price × markup percentage, minimum markup amount).
- Selling USD = selling CNY / CNY per USD exchange rate, rounded upward using the selected policy.

The calculation uses exact decimal integer arithmetic and saves integer USD cents. The public Model contract returns `variants[].salePrice` in major units of `saleCurrency`. Only complete, non-negative CNY prices are accepted. Missing prices remain unset, with a manual-pricing notice. Private `costPrice` fields and associated Model prices are never substituted for designer-product prices. Current Design Work imports keep their supported Default SKU mapping; a directly published designer-product `salePrice` is used when provided, otherwise its selling price remains blank.

No rules or exchange rate are assumed before configuration. Manual products are independent. New imports stay drafts and merchants can edit every generated price. Reimporting existing products, replacing Models and upgrading templates never reapplies these defaults to merchant-edited prices; newly added upgrade variants retain their existing unpriced-draft behavior. Order snapshots and customer checkout are unchanged.

For compatibility, old `minimumProfitCny` values are read as the minimum markup amount. Obsolete fields in old JSON configurations are ignored and never affect calculations. Reads do not rewrite saved configurations or product prices. The next explicit settings save writes only the four supported rules, with the existing optimistic version check.

Tests: `node --test tests/pricing.test.mjs tests/pricing-settings.test.mjs tests/pricing-imports.test.mjs`.
