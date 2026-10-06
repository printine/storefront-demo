import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PrintineConnection } from "@/components/admin/PrintineConnection";
import { PrintineAccount } from "@/components/admin/PrintineAccount";

export default function PrintineSettingsPage() {
  return <section className="printine-settings-page"><Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} /> Settings</Link><div className="head"><div><div className="admin-eyebrow">SETTINGS · INTEGRATION</div><h1>Printine Developer Center</h1><p className="muted">Manage your App connection and fulfillment account.</p></div></div><div className="settings-printine-grid"><PrintineConnection /><PrintineAccount /></div><div className="settings-related"><span>Fulfillment updates</span><p>Configure order notifications in <Link href="/admin/settings/webhooks">Webhooks</Link>, or review received events in <Link href="/admin/settings/webhooks/logs">Webhook logs</Link>.</p></div></section>;
}
