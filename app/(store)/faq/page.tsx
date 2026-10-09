import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { InfoPage } from "@/components/InfoPage";

export const metadata = pageMetadata("Print on Demand Demo FAQ", "Answers about trying the Printine POD demo: product customization, design previews, customer accounts, test checkout and order tracking.", "/faq");

const questions = [
  { question: "What is this print on demand demo?", answer: "This is an interactive Printine storefront example for makers and developers. You can browse products, try the available customization tools, preview designs and explore test checkout." },
  { question: "How do I personalize a product?", answer: "Choose a product and select its available customization mode. Some products have simple fields for text and photos; others open the Full Custom designer preview." },
  { question: "Do I need an account to check out?", answer: "No. The demo supports guest checkout. An account saves your profile, shipping addresses, and test orders placed while signed in. You can also save an earlier guest order with its access token." },
  { question: "How do I change my password?", answer: "If you are signed in, open Account settings and use the Change password form. All sessions are signed out after the change. Email recovery for a forgotten password is not connected yet." },
  { question: "Can I track a guest order?", answer: "Yes. Use the order number and access token from its confirmation link on the Track your order page. The order number alone is not enough to open private order details." },
  { question: "When will my item arrive?", answer: "The demo does not arrange real production or shipping. Delivery options let you evaluate checkout; connected Printine products may submit Sandbox requests to demonstrate fulfillment updates." },
  { question: "Can I return a personalized item?", answer: "The example catalog treats made-to-order items differently from ready-to-buy products. See the policy page for the demo rules shown in product descriptions." },
  { question: "Is this a real purchase?", answer: "No. Checkout saves a test order without charging a payment method. Any connected fulfillment workflow uses Sandbox requests, with no live production or shipping." },
];

export default function FaqPage() {
  return (
    <InfoPage eyebrow="Good to know" title="Print on demand demo FAQ" lead="A few quick answers about customizing products and trying test checkout.">
      <div className="faq-list">
        {questions.map((item) => <details key={item.question}><summary>{item.question}<span aria-hidden="true">+</span></summary><p>{item.answer}</p></details>)}
      </div>
      <p>Looking for your order? <Link href="/track-order">Track it here ↗</Link></p>
    </InfoPage>
  );
}
