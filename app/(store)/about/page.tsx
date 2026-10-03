import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage } from "@/components/InfoPage";

export const metadata: Metadata = { title: "About us | Canvas & Co." };

export default function AboutPage() {
  return (
    <InfoPage eyebrow="Our story" title="About us" lead="A little more meaning in the things you use every day.">
      <h2>Made personal</h2>
      <p>Canvas & Co. is a sample personalized-goods storefront built with Printine. It shows how someone can choose a product, add their own words or artwork, preview a design, and follow an order from one place.</p>
      <p>The products and shopping flow here are part of a reference implementation. They are designed to demonstrate the experience rather than operate as a live store.</p>
      <div className="info-callout"><span>✳</span><div><strong>Your idea is the starting point.</strong><p>Explore the catalog and imagine the everyday object only you could make.</p></div></div>
      <h2>What we&apos;re building</h2>
      <p>A simple path from a personal idea to a printed product: pick your canvas, make it yours, and see how fulfillment could fit into the journey.</p>
      <Link className="btn dark" href="/shop">Explore the shop ↗</Link>
    </InfoPage>
  );
}
