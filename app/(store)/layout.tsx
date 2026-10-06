import type { Metadata } from "next";
import "../globals.css";
import { StoreShell } from "@/components/StoreShell";
import { storeNavigation } from "@/lib/server/menus";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Canvas & Co.",
  description: "Pick a product, add your design, and we print and ship it. Powered by Printine.",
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
