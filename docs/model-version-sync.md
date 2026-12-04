# Store Model versions and gallery sync

Applies to `source_kind=model` / Full Custom products. A product's bound `source_version` is its editing and production template version. The gallery reads the latest publicly published presentation content, so the two versions can differ.

## Older versions keep working

Publishing an update to a Model in Mockup does not invalidate products already imported. Product lists, details, republishing and production data keep the bound version. The current catalog read confirms the Model is still publicly available; when the catalog version differs, the store reads the real historical snapshot through `manifest?version={sourceVersion}` and checks the Model ID, version and original variant mapping. A missing or invalid snapshot, a disconnected App, the wrong environment or a withdrawn Model still blocks use; latest content is never passed off as the old version.

The editor uses the manifest, assets and render data of the specified version directly. After the store upgrades a product, new designs use the product's new bound version; saved drafts and drafts in progress keep reading their own `model_version` after an ownership check. Model ID, App/environment, variant mapping, print areas and draft revision are still checked; designs are never copied across versions automatically and their geometry is never changed.

Designs already in a cart keep their Model version. Checkout freezes the original design, version, SKU and store price at the time of purchase; an upgrade never rewrites past orders or fulfillment jobs. Switching the bound App/environment or replacing the Model with a different one is not a lossless version upgrade, and the existing identity protection still applies.

## Automatic gallery sync

A Model product's gallery fetches the latest public catalog images and videos when the page is read, without changing the product's template binding. Media URLs carry their own `version`, and the image/video proxy reads the published snapshot for that version, so a republish after the list loads cannot mix files from another version. Merchant uploads, ordering and hidden preferences are kept; old preference IDs remain and new images are appended.

Store data does not need batch updates when an update is published. Presentation content syncs on the next read; a short-lived upstream catalog cache can still cause a brief delay. Image and detail requests check only the current product, not every remote product.

Easy Customize / Ready-to-buy Design Products stay fixed to their approved revision; gallery images from other revisions are not mixed into an existing work.

## Lossless upgrade

The Print-on-Demand card on an admin product shows the current template version and the latest published version, with **Check for updates** and **Upgrade to vN**.

- `GET /api/admin/products/{id}/model-version`: reads the upgrade plan; requires an admin session.
- `POST /api/admin/products/{id}/model-version`: owner/admin plus the same-origin mutation check. Submit the plan's `currentVersion`, `latestVersion` and `fingerprint`.
- Before saving, both version snapshots are read again and the plan, App/environment and variant bindings are checked for changes; the binding is checked again inside the transaction. An expired plan or a concurrent binding change returns 409.
- Existing variant database IDs, store SKUs, prices, compare-at prices, display names, statuses and order are kept, as are the product title, description, attributes, uploaded images, hidden/ordering preferences, SEO, categories and collections. Concurrent merchant price or title edits are not overwritten.
- New source variants are added with new store SKUs as unpriced drafts, while the existing priced variants stay on sale. A new variant can be sold only after the merchant prices and activates it.
- If the new version removes an existing variant or changes an original variant mapping, the automatic upgrade is blocked with an explanation. The old version stays usable and needs a separate migration plan.
- Changes to print areas are flagged in the confirmation dialog. Confirming an upgrade changes only the template used for future designs; existing drafts and orders keep their version.
- No new table or migration, and no change to SDK or Gateway/Mockup contracts.

## Verification

Tests use in-memory SQLite and a synthetic App and customer. They verify that a product on old v2 with latest v3 stays visible, the editor and production data stay on v2, the gallery follows v3, and that prices/SKUs, uploads and preferences, and past drafts/orders are unchanged after the upgrade. They also cover added/removed variants, mapping changes, invalid snapshots, withdrawal, saving old drafts, old carts, versioned assets, concurrent edits, permissions/CSRF and transaction rollback.

```sh
node --test tests/*.test.mjs
pnpm typecheck
node scripts/preview-model-versions.mjs
```

Browser QA uses the real upgrade component, API and released SDK. You can upgrade an in-memory product, check that the original draft and order are still on v2 with prices/SKUs kept, and open the original design in the SDK. It listens only on loopback, uses no real key or customer actions, and releases its temporary files and database on stop.
