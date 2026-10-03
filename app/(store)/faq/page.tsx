import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage } from "@/components/InfoPage";

export const metadata: Metadata = { title: "FAQ | Canvas & Co." };

const questions = [
  { question: "How do I personalize a product?", answer: "Choose a product and select its available customization mode. Some products have simple fields for text and photos; others open the Full Custom designer preview." },
  { question: "Do I need an account to check out?", answer: "No. The demo supports guest checkout. An account saves your profile, shipping addresses, and test orders placed while signed in. You can also save an earlier guest order with its access token." },
  { question: "How do I change my password?", answer: "If you are signed in, open Account settings and use the Change password form. All sessions are signed out after the change. Email recovery for a forgotten password is not connected yet." },
  { question: "Can I track a guest order?", answer: "Yes. Use the order number and access token from its confirmation link on the Track your order page. The order number alone is not enough to open private order details." },
  { question: "When will my item arrive?", answer: "This test checkout does not submit orders for production or shipping. Delivery methods at checkout are examples for evaluating the flow." },
  { question: "Can I return a personalized item?", answer: "The example catalog treats made-to-order items differently from ready-to-buy products. See the policy page for the demo rules shown in product descriptions." },
  { question: "Is this a real purchase?", answer: "No. Canvas & Co. is a reference storefront. Checkout does not charge a payment method or place a real fulfillment order." },
];

export default function FaqPage() {
  return (
    <InfoPage eyebrow="Good to know" title="Frequently asked questions" lead="A few quick answers about this personalized shopping demo.">
      <div className="faq-list">
        {questions.map((item) => <details key={item.question}><summary>{item.question}<span aria-hidden="true">+</span></summary><p>{item.answer}</p></details>)}
      </div>
      <p>Looking for your order? <Link href="/track-order">Track it here ↗</Link></p>
    </InfoPage>
  );
}
