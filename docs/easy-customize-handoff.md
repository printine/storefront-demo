# Easy Customize product and editor data

Scope: approved product/editor data, shop-owned semi-custom cart snapshots and
Sandbox checkout. Only confirmed-order designs and referenced image bytes are
archived to Printine. There is no payment or automatic production approval.

## Easy Customize checkout and order materials — 2026-10-13

Easy and Full Custom lines can share checkout. Shipping uses the existing local
delivery rules and server retail prices. Each Easy line requires an owned saved
snapshot, its immutable approved work revision/frozen Model and an explicitly
selected real Model variant. A local Default SKU alone cannot establish this
mapping. A changed work, unknown specification or missing image is rejected.

Checkout prepares only resources authorized by the approved context. It copies
the actual approved working image renditions, plus customer-uploaded originals,
into the same immutable order artwork storage used by Full Custom. Template
renditions are labeled `approved_working_asset` in frozen provenance; the public
Designer contract does not expose private designer originals, and these copies
are not claims of original-resolution or production-ready assets. Source bytes
are never resized. Only the composed display preview is bounded to the existing
550000-byte Sandbox preview limit; older oversized cart previews need re-adding.

The order freezes work/revision, Model/version/variant, physical print-area sizes
and mask identities, layout, edits, images, retail and preview atomically. Live
asset reads occur before the transaction, with ownership and digest rechecked at
commit. Missing resources roll back the whole order. Accepted checkout retries
reuse the frozen order and never fetch a retired work again.

The existing Sandbox request and artwork-manifest/upload paths send those frozen
files to Fulfillment Center. Its existing order design download and per-face
image/layout downloads apply to Easy orders as well. No new downstream API or
funding/production operation is introduced. Font/render support remains subject
to Fulfillment Center's existing renderer; font paths are not guessed or silently
replaced to generate a print file.

The shop admin and buyer order pages display Easy Customize, the selected Model
specification and the frozen preview. Delivery acceptance, source archival and
production readiness remain separate states.

Validation: `node --test tests/easy-orders.test.mjs tests/easy-cart.test.mjs`.
The Easy order tests cover mixed checkout, server price/identity, image copies,
ownership/version failures, atomic rollback, immutable retries and the actual
Fulfillment Center manifest/face-layout contract. Service doubles do not establish
deployed Gateway acceptance or production eligibility.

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
  printAreas: { id: string; name: string; widthMm: number; heightMm: number;
    maskAssetId: string | null; maskUrl: string | null;
    editorAssetId: string | null; editorUrl: string | null }[],
  capabilities: { approvedTemplateRead: true, editable: boolean,
    draftSave: false, checkout: boolean } // Requires a selected real specification in Sandbox
}
```

Mount the approved state from `context.designReference.design_data` as the
editor's initial data. It appears once in the response to avoid duplicating large
design documents. Preserve empty placement objects, vector geometry, Unicode,
workspace metadata, source identities and `customConfig`. Do not infer editing
permission from `customConfig.moveable` or use the unrestricted Full Custom
editor for Easy works. Enforce the validated `customization.fields` and
`capabilities.editable`.

For both Full Custom and Easy Customize, `basePlate.areas[].image` prefers the complete `editorAssetId/editorUrl` SVG, containing the `bg` outline and red `cover` guides. The shop returns only its same-origin, frozen-version/revision-scoped proxy. `printAreas` keeps the separate `maskAssetId/maskUrl` for pure clipping. Legacy models without an editor resource fall back to the mask; a configured editor resource with no authorized file mapping is an error, not a substitute from another version. This does not resize existing workspaces or change saved design coordinates. Lock guide paths and exclude them from user-design saves and print exports; they are not a calibrated millimetre bleed guarantee.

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

## Cold preview performance and SDK handoff — 2026-10-19

The gallery prepares only its selected view, shows progress while the first text
fitting canvas loads, and keeps text input synchronous while fitting runs.
Overlapping edits retain the latest text and style together. Failed edits keep
their draft for retry and prevent adding an older document to the bag.
For a canonical published Easy product, the server starts its approved context
read alongside live product metadata. If the store SKU has no saved Model
variant binding, selection waits for the same verified frozen Model metadata
used by the page; it never invents or saves a binding. The initial client effect
consumes that serialized Promise, avoiding a second request after HTML/hydration.
Live availability checks still gate the page and all context
identities are checked again in the client. Changing specifications or retrying
permanently abandons the initial Promise and performs a fresh API read.
Concurrent gallery metadata reads share only an in-flight request; completed
results are not cached, so later reads still observe publication withdrawals.

SDK `0.1.14` is implemented in `printine/printine-designer`, `feat/render`, commit
`1c7817b73ad403fb766659ded20f545af3b5f5c4`. Its local npm tarball passed the
storefront typecheck and production Next build. It removes empty design masks
from pixel-map preparation/composition and adds a lightweight
`@printine/designer/semi-renderer` entry with lazy legacy Pixi loading.
The npm maintainer published the package. The storefront pins the official
registry version `0.1.14` and loads both dynamic components through
`@printine/designer/semi-renderer`. Keep that lightweight entry when upgrading;
the root SDK entry also exposes the complete editor and its optional 3D stack.


The canonical Easy route streams a code-only SDK preparation component and the
existing detail skeleton while remote metadata is pending. This loads the same
lightweight SDK entry before the template arrives; it fetches no design resources
and performs no composition. The gallery can also mount its paused, empty renderer
while context is pending, then prepares only the currently selected view. Text
fitting passes each synchronized target's actual font metadata to the SDK and
waits for it, so earlier renderer availability cannot fit against a fallback font.

Explicit published Designer `view:` images use the local binding and the live
Designer media-bytes endpoint directly. That endpoint validates current public
access, the exact frozen publication revision, and view ownership. This avoids an
extra full-product JSON request per concurrent image group. Local publication,
connection and visibility are checked before and after the bytes request. Model,
legacy cover, and admin-preview media retain their existing metadata path.
