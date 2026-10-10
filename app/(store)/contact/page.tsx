import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { InfoPage } from "@/components/InfoPage";

export const metadata = pageMetadata("Contact the Demo Team", "Find help for the Printine print on demand demo, product customization and test order tracking.", "/contact");

export default function ContactPage() {
  return (
    <InfoPage eyebrow="Get in touch" title="Contact us" lead="The quickest place to start depends on what you need help with.">
      <div className="info-card-grid">
        <Link className="info-link-card" href="/track-order"><span>01 / Orders</span><strong>Track your order</strong><p>See the latest status and timeline for a demo order.</p><b aria-hidden="true">↗</b></Link>
        <Link className="info-link-card" href="/faq"><span>02 / Answers</span><strong>Browse FAQs</strong><p>Find details about customizing, checkout, and delivery.</p><b aria-hidden="true">↗</b></Link>
      </div>
      <h2>For store operators</h2>
      <p>This storefront is a demo and has no staffed support inbox or message submission service. Before using it for real customers, add your support email or contact form and connect it to your help desk.</p>
      <div className="info-callout"><span>✳</span><div><strong>Have an order confirmation link?</strong><p>Use its order number and access token on the tracking page to open your demo order.</p></div></div>
    </InfoPage>
  );
}
