# Easy Customize product and editor data

Scope: product details and **read-only data for the POD team to mount its editor**.
This change does not implement Easy editor saving, cart, checkout or fulfillment.
Editable consumer drafts remain shop-owned; only confirmed orders are archived to
Printine when the separate purchasing contract is implemented.

## Product details

Easy products display the store's USD selling price, their approved work's fixed
model specifications, attributes, making time and package measurements. Saved
merchant attributes, production estimates and package values take precedence.
Model specifications are references for editing, not newly created store SKUs.
The existing local `Default` SKU retains its ID, price and `sourceVariantId=null`.
No first/only model variant is assigned to it automatically.

The ordinary Gateway work detail adds a small `model` summary and
`customizationContext`. Large Fabric documents and image bytes are loaded only
when the editor requests them. Source cost and designer procurement data are not
buyer-facing fields.

## POD host request

Read `data-customization-context-url` on the Easy product section, or request:

```text
GET /api/store/customization-context?productId={storeProductId}&variantId={storeVariantId}
```

Optional `modelVariantId` selects a real specification in the fixed model for
editor display. It does not create a store SKU or establish a fulfillment mapping.

HTTP 200 directly returns an object without a `data` envelope:

```ts
{
  schemaVersion: 1,
  mode: "easy_customize",
  workId: string,
  revision: number,           // Approved work revision, independent of model version
  modelId: string,
  modelVersion: number,       // From that revision's completed generation
  modelVariantId: string | null,
  model: { specifications: unknown[], variants: unknown[] /* public frozen facts */ },
  basePlate: BasePlate,       // Same adapter used for Full Custom
  previewViews: CustomizationPreviewView[],
  productInfo: { title: string, price: number, currency: "USD", variantTitle: string },
  store: { productId: string, variantId: string, sku: string,
    priceCents: number, currency: "USD", sourceVariantId: string | null },
  designReference: { design_data: Record<string, unknown> /* exact approved Fabric state */ },
  customization: { fields: unknown[] /* validated fields including placementId */ },
  approvedCustomization: unknown, // Original approved rules, for diagnosing inconsistencies only
  permissionIssues: unknown[],
  assets: unknown[],          // Shop-proxied working images/model assets/fonts
  capabilities: { approvedTemplateRead: true, editable: boolean,
    draftSave: false, checkout: false }
}
```

Mount the approved state from `context.designReference.design_data` as the
editor's initial data. It appears once in the response to avoid duplicating large
design documents. Preserve empty placement objects, vector geometry, Unicode,
workspace metadata, source identities and `customConfig`. Do not infer editing
permission from `customConfig.moveable` or use the unrestricted Full Custom
editor for Easy works. Enforce the validated `customization.fields` and
`capabilities.editable`.

The shop calls the unified Gateway's
`GET /v1/design-products/{workId}/customization-context?revision={approvedRevision}`.
The original App key stays on the server. Artwork working images, fonts and model
assets are rewritten to `/api/store/easy-customization-assets/...`; these requests
repeat current publication, App/environment, distribution and work revision checks.
No designer cookie, original image URL, R2 key or whole personal image library is
given to a shopper. Use the returned resource URLs as-is, including their revision.

404/409 means the product, source revision, grant, model geometry or resource is
unavailable. 413 bounds the editor context at 32 MiB. Do not retry with the latest
model version, another work, arbitrary asset URLs or a sample blank template.
The paired Designer API retains its existing 512 KiB saved-template limit; the
shop's larger bound applies to the whole context envelope, not to a new template
size allowance.

## Readability and editing are separate

An approved template can be read even if its older customization rules do not
identify real template objects. In that case `customizationContext.available=true`
but `editable=false`; the full context returns the actual design,
`customization.fields=[]` and `permissionIssues`. The original schema in
`approvedCustomization` is diagnostic data and must not unlock anything. The
buyer sees “Personalization settings need review.” rather than unusable inputs.
Correct the rule identifiers in the author's editor and submit a new approved
revision; refreshing the store work remains an explicit merchant operation.

The inspected umbrella work currently has two rule identifiers that match no
approved Fabric object. Its frozen design exists (eight placement states), and
the new data path must expose that true state rather than inventing editable text
or modifying the published work silently.

## Verification

```sh
node --test tests/easy-customization-context.test.mjs tests/easy-product-details.test.mjs tests/easy-customization.test.mjs tests/customization-gallery.test.mjs
pnpm typecheck
```

Checks cover real template value preservation, model/store identity separation,
read-only invalid permissions, stale work/model/App and malformed resource
rejection, protected image streaming, store overrides and lightweight detail
props. The paired Designer distribution tests cover approved revisions, field
matching, source ownership and grants. These checks do not establish that the
POD team's interactive editor, saving or Easy checkout is implemented.

## Release verification — 2026-10-12

Storefront implementation `57b77ee` is active at 100% as Cloudflare version
`4f47d54b-8d61-4829-b28b-d0253b99db53`. Designer distribution implementation
`dcffbaa` is active at 100% as `380506a8-522b-45a7-b60a-fd97fa6f4b89`; its verified
previous Worker baseline, author frontend and existing email features were
retained. Gateway routes, database identities, secrets and financial/production
gates were not changed.

The actual published umbrella product returned HTTP 200 through the storefront
and unified Gateway, with 8 design areas, 7 render views, fixed Model v1, 97
controlled resource references and the store price USD 26. Its context was
473,808 bytes and took about 5.0 seconds in one observed request. An Artwork PNG
working preview, an approved image-option PNG display rendition and a Model SVG
each returned 200 through the shop proxy; no original image was requested.
The original two approved rule IDs remain unmatched, so `editable=false`,
`customization.fields=[]` and two diagnostics are returned. No production work,
consumer draft, order or publication revision was modified for verification.

All 166 store tests, the production build and actual HTTP integration smoke
passed; Designer's 19 focused checks and build passed. At a 390 px browser
viewport, body/document width remained 390 px. This verifies the data handoff,
not the POD team's future interactive editor or a general latency guarantee.
