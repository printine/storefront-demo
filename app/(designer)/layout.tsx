import type { Metadata } from "next";
import "../globals.css";

export const metadata: Metadata = {
  title: "Customize your product · Canvas & Co.",
  robots: { index: false, follow: false },
};

export default function DesignerLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
