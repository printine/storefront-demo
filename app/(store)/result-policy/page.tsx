import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { InfoPage } from "@/components/InfoPage";

export const metadata = pageMetadata("Demo Returns and Results Policy", "Explore the sample personalized-product results and returns policy used in the Printine POD demo.", "/result-policy");

export default function ResultPolicyPage() {
  return (
    <InfoPage eyebrow="Store information" title="Result Policy" lead="How this demo describes an item that arrives differently than expected.">
      <div className="info-notice">Demo content: no real returns, remakes, or refunds are processed by this prototype.</div>
      <h2>Personalized items</h2>
      <p>The example catalog describes a remake for a print defect on made-to-order items. Because these items are created from a personal design, the sample product descriptions do not offer a general change-of-mind return.</p>
      <h2>Ready-to-buy items</h2>
      <p>The mug and tote product descriptions show an example 14-day return window for unused items. A live store must provide its own eligibility, timing, and return instructions.</p>
      <h2>Checking an order result</h2>
      <p>Start with your <Link href="/track-order">order details</Link> to review what was placed. This demo has no staffed support or returns portal, so a store operator should connect a real contact channel before launch.</p>
    </InfoPage>
  );
}
