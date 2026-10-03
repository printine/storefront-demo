import type { Metadata } from "next";
import { InfoPage } from "@/components/InfoPage";

export const metadata: Metadata = { title: "Privacy Policy | Canvas & Co." };

export default function PrivacyPage() {
  return (
    <InfoPage eyebrow="Store information" title="Privacy Policy" lead="A plain-language note about the data used by this demo.">
      <div className="info-notice">Demo content: this describes the current local prototype, not a privacy notice for a live store.</div>
      <h2>Account and browser data</h2>
      <p>Registered account details and saved shipping addresses are stored in this demo&apos;s local server database. The cart and demo orders remain in your browser&apos;s local storage. Clearing browser site data removes the browser copy, but does not delete registered account details or saved addresses from the server.</p>
      <h2>Checkout and order lookup</h2>
      <p>Checkout and order tracking are simulated in the browser. A guest order requires its order number and access token to be viewed. The current prototype does not have a connected payment processor, support inbox, or production order database.</p>
      <h2>Before a real launch</h2>
      <p>A production storefront should document its actual hosting, analytics, payment, fulfillment, retention, and customer support practices. Replace this page with a policy tailored to those services before collecting real customer information.</p>
    </InfoPage>
  );
}
