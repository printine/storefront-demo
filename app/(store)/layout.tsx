import type { Metadata } from "next";
import "../globals.css";
import { StoreShell } from "@/components/StoreShell";
import { storeNavigation } from "@/lib/server/menus";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL, pageMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  ...pageMetadata(SITE_TITLE, SITE_DESCRIPTION, "/", { home: true }),
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: `%s | ${SITE_NAME}` },
  alternates: undefined,
  applicationName: SITE_NAME,
  robots: { googleBot: { "max-image-preview": "large" } },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <StoreShell navigation={storeNavigation()}>{children}</StoreShell>
      </body>
    </html>
  );
}
