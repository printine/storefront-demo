# Store files

**Content → Files** is the merchant's public media library. Existing images and new uploads from the product, category, collection, and description editors appear here. Images uploaded in Files are available in the product editors' existing image pickers. Customer design drafts and original fulfillment artwork remain in their separate storage.

Search file names or image alt text, filter by type, sort, and page through the library. Click a thumbnail/name to preview images and videos, rename the file, edit image alt text, copy its URL, download it, and inspect resource references. Product galleries read the latest alt text; newly inserted description images inherit it. Existing description HTML keeps its authored alt text.

Uploads support JPEG/PNG/WebP up to 3 MiB, and MP4/WebM/PDF/UTF-8 CSV/UTF-8 TXT/ZIP up to 20 MiB. Up to 20 files can be selected per browser upload. Each upload has its own result: a failure does not undo successfully uploaded files. Content signatures and extensions are validated; HTML/SVG and arbitrary executables are unsupported. These files have public URLs suitable for storefront content and download links.

File IDs and public paths stay stable on rename. Extensions remain unchanged. Binary replacement and media transformations are not implemented. Original bytes are stored in local SQLite: images reuse `catalog_images`, other files use `content_files`. File metadata has revisions to reject stale writes. Videos support single byte-range requests for seeking; documents are delivered as attachments with `nosniff`. Download responses bypass caches so renamed filenames are current.

The one-time `content_files_v1` migration retains existing catalog images. New merchant image uploads are retained immediately and no longer expire as abandoned uploads. They remain in Files until explicitly deleted.

Bulk deletion requires confirmation and is atomic. References from product covers/galleries/descriptions, categories, collections, nested menu links, and saved order snapshots block deletion. Remove those references first. Arbitrary copied external links and unsaved editors cannot be tracked; deleting an unreferenced file invalidates those links. Server checks run again inside the deletion transaction.

## API

- `GET /api/admin/files?q=&kind=image|video|file&sort=newest|oldest|name&page=1`: metadata and references, 30 files per page; no binary payloads.
- `POST /api/admin/files`: multipart field `file`; returns `{file}`.
- `GET /api/admin/files/:id`: metadata and references.
- `PATCH /api/admin/files/:id`: `{name, altText, revision}`.
- `DELETE /api/admin/files`: `{files: [{id, revision}]}`, up to 50 unique files.
- Images keep `/api/store/catalog-images/:id`; videos/downloads use `/api/store/files/:id`. Append `?download=1` to download the original.

Admin reads require an active session. Upload, edit, and delete require owner/admin access and the existing same-origin mutation guard. Staff can view, preview, copy, and download files.

Design reference: [Shopify uploading and managing files](https://help.shopify.com/en/manual/shopify-admin/productivity-tools/file-uploads).
