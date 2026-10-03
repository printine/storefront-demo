import Link from "next/link";
import { PrintineConnection } from "@/components/admin/PrintineConnection";

export default function SettingsPage() {
  return <section>
    <div className="head"><div><div className="eyebrow">SYSTEM <span>·</span> CONFIGURATION</div><h1>Settings</h1><div className="muted">Connect a Printine App and configure storefront delivery.</div></div></div>
    <div className="editor">
      <div className="stack">
        <PrintineConnection />
        <div className="box"><h3>Shipping and delivery</h3><p className="muted">Choose checkout destinations, delivery methods and customer prices.</p><Link className="btn" href="/admin/settings/shipping">Manage shipping ↗</Link></div>
      </div>
      <aside className="stack"><div className="box"><h3>Integration scope</h3><p className="muted">The connected API key reads published models and designer products. Import basic listings from the remote catalog, then publish them to the shop.</p><p className="muted">POD personalization belongs to the editor integration. Printine order submission is planned for phase two.</p><Link className="btn" href="/admin/products/import">Open Printine catalog ↗</Link></div></aside>
    </div>
  </section>;
}
