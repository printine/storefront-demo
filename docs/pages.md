# Pages

Content → Pages follows Shopify's page list/editor pattern: title and rich text, visibility, scheduled publication, preview, and search engine listing. New pages start Hidden and are not automatically added to a menu. Add a saved page through Content → Menus → Add menu item → Pages & store links.

## Managing pages

- Search titles/content, filter All / Visible / Hidden / Scheduled, and sort by title or most recent update. Lists paginate at 30 pages.
- Add and edit content with headings, lists, links, tables, images from Files, or supported HTML. Title: 150 characters; content: 50,000 plain characters / 250,000 HTML characters.
- Visible pages are served at `/pages/<handle>`. Hidden pages and future scheduled pages return not found to customers. A schedule is evaluated at request time, so no background job is required. Times are stored as UTC seconds; the editor shows the browser's time zone.
- Preview opens the **saved** version using `?preview=1`. A valid admin session is required to see hidden or scheduled content; preview metadata is noindex/nofollow. Unsaved edits are not public.
- Search engine title (70 characters), meta description (320), and URL handle can be edited. Menu references use stable page IDs and follow handle changes. Old shared URLs do not redirect automatically.
- Bulk Make visible publishes immediately and clears schedules; Hide clears schedules. Delete requires confirmation. Deletion preserves uploaded files and causes page resource links to disappear from storefront navigation.
- Existing built-in About / FAQ / Contact / policy routes are preserved. Pages manages newly authored content at `/pages/...`.

## Storage and access

`store_pages` stores sanitized HTML, searchable text, visibility, publish_at, SEO fields, timestamps and an optimistic revision. Existing SQLite files receive the new table through normal schema initialization (version 32). No starter content is inserted.

`GET/POST/PATCH /api/admin/pages` lists, creates and performs atomic bulk operations. `GET/PATCH/DELETE /api/admin/pages/:id` reads, saves or deletes an individual page. All require a session; only owners/admins can mutate. Mutations require the same-origin request header and use revisions to reject stale edits. Bulk actions validate every selected revision before changing anything.

HTML is sanitized on save and on storefront rendering using the established description allowlist. Scripts/event handlers, unsafe schemes and remote image sources are removed. Library images must exist before saving and become retained. Files checks Page HTML (including document links) before allowing deletion of referenced assets, including assets in hidden pages.

## Validation

`node --test tests/pages.test.mjs tests/menus.test.mjs tests/files.test.mjs`

Reference: [Shopify — Adding and editing pages](https://help.shopify.com/en/manual/online-store/add-edit-pages).
