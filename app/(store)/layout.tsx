import type { Metadata } from "next";
import "../globals.css";
import { StoreShell } from "@/components/StoreShell";
import { listCategories } from "@/lib/server/catalog";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Canvas & Co.",
  description: "Pick a product, add your design, and we print and ship it. Powered by Printine.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <StoreShell categories={listCategories().filter((item) => item.status === "active" && !item.parentId).map(({ name, slug }) => ({ name, slug }))}>{children}</StoreShell>
      </body>
    </html>
  );
}
