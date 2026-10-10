import { pageMetadata } from "@/lib/seo";
import { InfoPage } from "@/components/InfoPage";

export const metadata = pageMetadata("Demo Terms of Service", "Read the sample terms for using the Printine POD storefront demo and its test shopping features.", "/terms-of-service");

export default function TermsPage() {
  return (
    <InfoPage eyebrow="Store information" title="Terms of Service" lead="How this reference storefront is intended to be used.">
      <div className="info-notice">Demo content: this page is a starting point for a store operator and is not a production terms agreement.</div>
      <h2>About this demo</h2>
      <p>Canvas & Co. is an example storefront with a saved catalog, customer accounts, and test checkout orders. Completing checkout here does not charge a payment method, submit a fulfillment order, or send a confirmation email.</p>
      <h2>Product designs</h2>
      <p>The customization tools illustrate how customer supplied text and artwork could be used on products. Only use material you have permission to reproduce. A live store should provide its own content rules and review process.</p>
      <h2>Prices and availability</h2>
      <p>Prices, product details, shipping amounts, and timelines shown in this demo are examples. A live store must publish its own current terms before accepting real purchases.</p>
      <h2>Questions</h2>
      <p>For help with this demonstration, see the FAQ and contact page. Store operators should replace this sample page with terms reviewed for their business and location before launch.</p>
    </InfoPage>
  );
}
