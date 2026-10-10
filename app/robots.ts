import type { MetadataRoute } from "next";
import { canonicalUrl } from "@/lib/seo";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: ["/", "/api/store/printine-images/", "/api/store/product-media/", "/api/store/catalog-images/"], disallow: "/api/" },
    sitemap: canonicalUrl("/sitemap.xml"),
  };
}
