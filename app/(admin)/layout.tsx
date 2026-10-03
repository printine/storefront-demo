import type { Metadata } from "next";
import "../admin-globals.css";

export const metadata: Metadata = {
  title: "Printine Admin",
  description: "Printine POD commerce admin demo",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
