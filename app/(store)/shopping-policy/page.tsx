import { pageMetadata } from "@/lib/seo";
import { InfoPage } from "@/components/InfoPage";

export const metadata = pageMetadata("Demo Shopping Policy", "Learn how product customization, delivery options and test checkout work in the Printine print on demand demo.", "/shopping-policy");

export default function ShoppingPolicyPage() {
  return (
    <InfoPage eyebrow="Store information" title="Shopping Policy" lead="What to expect while shopping in this demonstration.">
      <div className="info-notice">Demo content: these shopping details are examples, not live purchase terms.</div>
      <h2>Products and customization</h2>
      <p>The catalog contains sample ready-to-buy and personalized products. Each product page shows its available sizes, colors, customization options, and example production timing.</p>
      <h2>Prices and checkout</h2>
      <p>Prices are displayed in US dollars. The demo checkout requests delivery prices from this store&apos;s server and creates a local demo order, but it does not collect payment or submit an order for production.</p>
      <h2>Delivery estimates</h2>
      <p>Product pages show example production windows. Checkout lists the countries and delivery methods currently enabled in the demo store&apos;s Shipping and delivery settings. Prices and transit estimates vary by destination and are examples, not live Printine commitments.</p>
      <h2>After checkout</h2>
      <p>Use your demo order number and access token to view its progress. For information about an unexpected print result or a ready-to-buy return, see the Result Policy.</p>
    </InfoPage>
  );
}
