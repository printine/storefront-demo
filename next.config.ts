import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  images: { unoptimized: true },
  turbopack: { root: path.resolve(process.cwd()) },
  async headers() {
    const privatePaths = ["/admin/:path*", "/account/:path*", "/orders/:path*", "/cart", "/checkout", "/track-order", "/forgot-password", "/customize/:path*", "/products/:slug"];
    const headers = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    return [...privatePaths.map(source => ({ source, headers })), { source: "/:path*", has: [{ type: "query" as const, key: "preview", value: "1" }], headers }];
  },
};

export default nextConfig;
