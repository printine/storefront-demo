import Link from "next/link";
import { ChevronRight, CreditCard, FileClock, KeyRound, LogIn, Palette, ShieldCheck, Tags, Truck, Webhook } from "lucide-react";

const groups = [
  {
    title: "Store experience",
    description: "Customer accounts and customization.",
    items: [
      { href: "/admin/settings/editor-colors", title: "Editor colors", description: "Preset colors, names, and palette order in the product editor.", icon: Palette },
      { href: "/admin/settings/google", title: "Google sign-in", description: "Customer sign-in, OAuth credentials, and redirect URI.", icon: LogIn },
    ],
  },
  {
    title: "Commerce",
    description: "Checkout payments and delivery.",
    items: [
      { href: "/admin/settings/pricing", title: "Pricing", description: "Default SKU margins, cost reserves, exchange rate, and rounding.", icon: Tags },
      { href: "/admin/settings/stripe", title: "Stripe payments", description: "Stripe Checkout test keys and payment webhooks.", icon: CreditCard },
      { href: "/admin/settings/shipping", title: "Shipping and delivery", description: "Shipping destinations, delivery methods, and checkout rates.", icon: Truck },
    ],
  },
  {
    title: "Security",
    description: "Merchant fulfillment payment protection.",
    items: [
      { href: "/admin/settings/security", title: "Payment security", description: "Authenticator verification, recovery codes, and manual payment protection.", icon: ShieldCheck },
    ],
  },
  {
    title: "Integrations",
    description: "API access and fulfillment updates.",
    items: [
      { href: "/admin/settings/printine", title: "Printine API Connection", description: "App credentials, environment, scopes, and connection verification.", icon: KeyRound },
      { href: "/admin/settings/webhooks", title: "Webhooks", description: "Signed fulfillment notifications and connection tests.", icon: Webhook },
      { href: "/admin/settings/webhooks/logs", title: "Webhook logs", description: "Received events, verification results, and processing errors.", icon: FileClock },
    ],
  },
];

export default function SettingsPage() {
  return <section className="settings-home">
    <div className="head"><div><h1>Settings</h1><p className="muted">Configure your store, payments, and integrations.</p></div></div>
    <div className="settings-groups">{groups.map((group) => <section key={group.title} className="settings-group" aria-label={group.title}>
      <div className="settings-group-heading"><h2>{group.title}</h2><p>{group.description}</p></div>
      <div className="settings-rows">{group.items.map(({ href, title, description, icon: Icon }) => <Link key={href} href={href} className="settings-row">
        <span className="settings-row-icon"><Icon size={18} aria-hidden="true" /></span>
        <span className="settings-row-copy"><strong>{title}</strong><span>{description}</span></span>
        <ChevronRight size={16} className="settings-row-arrow" aria-hidden="true" />
      </Link>)}</div>
    </section>)}</div>
  </section>;
}
