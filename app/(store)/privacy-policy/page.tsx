import { pageMetadata } from "@/lib/seo";
import { InfoPage } from "@/components/InfoPage";

export const metadata = pageMetadata("Demo Privacy Policy", "Read the sample privacy information for accounts, saved designs and test orders in the Printine storefront demo.", "/privacy-policy");

export default function PrivacyPage() {
  return (
    <InfoPage eyebrow="Store information" title="Privacy Policy" lead="A plain-language note about the data used by this demo.">
      <div className="info-notice">Demo content: this describes the current local prototype, not a privacy notice for a live store.</div>
      <h2>Account and browser data</h2>
      <p>Registered account details, saved shipping addresses, and test checkout orders are stored in this demo&apos;s local server database. The cart remains in your browser&apos;s local storage. Clearing browser site data removes the cart, but does not delete server records.</p>
      <h2>Checkout and order lookup</h2>
      <p>Test checkout orders are saved on the server. A guest order requires its order number and access token to be viewed. Orders placed while signed in appear in that customer&apos;s account. The current prototype does not have a connected payment processor, support inbox, or production fulfillment.</p>
      <h2>Before a real launch</h2>
      <p>A production storefront should document its actual hosting, analytics, payment, fulfillment, retention, and customer support practices. Replace this page with a policy tailored to those services before collecting real customer information.</p>
    </InfoPage>
  );
}
