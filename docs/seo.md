# Print on Demand Demo SEO

The public demo targets people exploring a **print on demand demo**, **POD storefront example**, product customization, and a Printine integration. Canvas & Co. remains the sample store brand; the site's search identity is **Printine Demo**.

- Homepage title: `Print on Demand Demo | Printine`.
- Public pages have individual titles, descriptions, canonical URLs, Open Graph and Twitter cards. Product and CMS metadata preserve merchant SEO text.
- Homepage `WebSite` JSON-LD supplies the site name and canonical origin. There are no fabricated review ratings or live-purchase structured offers.
- `/sitemap.xml` includes public information pages, available published products with active priced variants, and visible CMS pages whose publication date has arrived. Private paths, previews, filters, hidden/scheduled content, and archived fixture products are omitted.
- `/robots.txt` permits public pages and product image proxies. Account, order, admin, cart, checkout, customization and recovery pages use `noindex, nofollow`; private paths and preview requests also receive `X-Robots-Tag` headers. These pages remain crawlable so search engines can see the exclusion rules. Existing authentication still controls access.
- Filtered shop pages point to `/shop` and are marked `noindex`. Product variants point to the base product URL; personal draft/edit URLs and admin previews are marked `noindex`.
- Social sharing uses the static 1200 × 630 PNG in `public/printine-demo-og.png`, with its editable SVG source alongside it. Product pages use their public cover image when available.

## Configuration

Set `NEXT_PUBLIC_SITE_URL` to the canonical public origin **before building**. It defaults to `https://demo.printine.dev`; forks should change it to their own domain. This value controls metadata, JSON-LD, robots and sitemap URLs.

The homepage, About and footer link to `https://github.com/printine/storefront-demo` by default, including while the repository is being prepared for public release. `NEXT_PUBLIC_SOURCE_CODE_URL` optionally overrides that project URL. Displaying the link does not change repository visibility or choose a license; About describes the planned source release without claiming that the repository is already public. The footer's “Powered by Printine” link opens `https://developers.printine.dev/`.

## Search Console

When ready, verify `demo.printine.dev` in Google Search Console and submit `https://demo.printine.dev/sitemap.xml`. Use URL Inspection to check the homepage and a public product. Search engines choose when to crawl/index pages and may rewrite result titles; these changes do not guarantee ranking or search traffic.

References: [Google title-link guidance](https://developers.google.com/search/docs/appearance/title-link), [noindex rules](https://developers.google.com/search/docs/crawling-indexing/block-indexing), [site names](https://developers.google.com/search/docs/appearance/site-names).
