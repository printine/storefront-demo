import Link from "next/link";
import { ArrowUpRight, CreditCard, FileClock, KeyRound, LogIn, Palette, Truck, Webhook } from "lucide-react";

const sections = [
  { href: "/admin/settings/editor-colors", title: "Editor colors", description: "Choose the shared preset colors customers can use in the product editor.", icon: Palette, detail: "Public palette, color names & order" },
  { href: "/admin/settings/printine", title: "Printine Developer Center", description: "Connect your App, manage API access, and view your fulfillment balance.", icon: KeyRound, detail: "App connection & fulfillment account" },
  { href: "/admin/settings/google", title: "Google sign-in", description: "Let customers sign in or create an account with Google.", icon: LogIn, detail: "OAuth client & redirect URI" },
  { href: "/admin/settings/stripe", title: "Stripe payments", description: "Collect checkout payments with Stripe Checkout in test mode.", icon: CreditCard, detail: "Sandbox keys & webhook" },
  { href: "/admin/settings/shipping", title: "Shipping and delivery", description: "Choose where you ship, delivery methods, and the prices customers see at checkout.", icon: Truck, detail: "Destinations, delivery methods & rates" },
  { href: "/admin/settings/webhooks", title: "Webhooks", description: "Configure signed fulfillment updates and check whether a test reaches your store.", icon: Webhook, detail: "Endpoint, signing secret & connection test" },
  { href: "/admin/settings/webhooks/logs", title: "Webhook logs", description: "Review received events, verification results, and any delivery or processing errors.", icon: FileClock, detail: "Delivery history & troubleshooting" },
];

export default function SettingsPage() {
  return <section className="settings-home">
    <div className="head"><div><div className="admin-eyebrow">SYSTEM · CONFIGURATION</div><h1>Settings</h1><p className="muted">Manage your editor, store connections, and delivery preferences.</p></div></div>
    <div className="settings-sections">{sections.map(({ href, title, description, icon: Icon, detail }) => <Link key={href} href={href} className="settings-section"><div className="settings-section-top"><span className="settings-section-icon"><Icon size={23} /></span><ArrowUpRight size={19} className="settings-section-arrow" /></div><h2>{title}</h2><p>{description}</p><span className="settings-section-detail">{detail}</span></Link>)}</div>
    <p className="settings-home-help">Choose a section to view and update its settings.</p>
  </section>;
}
