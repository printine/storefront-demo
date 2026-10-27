"use client";

import Link from "next/link";
import { ChevronRight, CreditCard, FileClock, FileCode, KeyRound, LogIn, Mail, Palette, ShieldCheck, Tags, Truck, Users, Webhook, type LucideIcon } from "lucide-react";

import { useAdminIsOwner } from "@/components/admin/AdminAccess";

type SettingsItem = { href: string; title: string; description: string; icon: LucideIcon; ownerOnly?: boolean };
const groups: { title: string; description: string; items: SettingsItem[] }[] = [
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
      { href: "/admin/settings/pricing", title: "Pricing", description: "SKU markup, minimum markup, exchange rate, and rounding.", icon: Tags },
      { href: "/admin/settings/stripe", title: "Stripe payments", description: "Stripe Checkout test keys and payment webhooks.", icon: CreditCard },
      { href: "/admin/settings/shipping", title: "Shipping and delivery", description: "Shipping destinations, delivery methods, and checkout rates.", icon: Truck },
    ],
  },
  {
    title: "Security",
    description: "Sign-in security, payment protection, and team access.",
    items: [
      { href: "/admin/settings/users", title: "Users", description: "Manage admin accounts, roles, and store access.", icon: Users, ownerOnly: true },
      { href: "/admin/settings/authentication", title: "Authentication", description: "Your admin password and sign-in session security.", icon: KeyRound },
      { href: "/admin/settings/turnstile", title: "Cloudflare Turnstile", description: "Managed verification, protected sign-in actions, and administrator recovery.", icon: ShieldCheck },
      { href: "/admin/settings/payment-2fa", title: "Printine Payment 2FA", description: "Authenticator verification, recovery codes, and manual payment protection.", icon: ShieldCheck },
    ],
  },
  {
    title: "Notifications",
    description: "Customer and administrator emails.",
    items: [
      { href: "/admin/settings/email", title: "Email Notifications", description: "SMTP or email API, sender identity, templates, and notification preferences.", icon: Mail },
      { href: "/admin/settings/email/templates", title: "Email Templates", description: "Edit notification subjects, HTML, variables, previews, and shared branding.", icon: FileCode },
      { href: "/admin/settings/email/logs", title: "Email Delivery Logs", description: "Delivery attempts, provider acceptance, failures, and safe retries.", icon: FileClock },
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
  const isOwner = useAdminIsOwner();
  return <section className="settings-home">
    <div className="head"><div><h1>Settings</h1><p className="muted">Configure your store, payments, and integrations.</p></div></div>
    <div className="settings-groups">{groups.map((group) => <section key={group.title} className="settings-group" aria-label={group.title}>
      <div className="settings-group-heading"><h2>{group.title}</h2><p>{group.description}</p></div>
      <div className="settings-rows">{group.items.filter(item => !item.ownerOnly || isOwner).map(({ href, title, description, icon: Icon }) => <Link key={href} href={href} className="settings-row">
        <span className="settings-row-icon"><Icon size={18} aria-hidden="true" /></span>
        <span className="settings-row-copy"><strong>{title}</strong><span>{description}</span></span>
        <ChevronRight size={16} className="settings-row-arrow" aria-hidden="true" />
      </Link>)}</div>
    </section>)}</div>
  </section>;
}
