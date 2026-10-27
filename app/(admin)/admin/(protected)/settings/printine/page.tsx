import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PrintineConnection } from "@/components/admin/PrintineConnection";

export default function PrintineSettingsPage() {
  return <section className="printine-settings-page">
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className="head"><div><h1>Printine API Connection</h1><p className="muted">Manage the App credentials used by this store.</p></div></div>
    <p className="api-key-help">Need an App API key? <a href="https://developers.printine.dev/" target="_blank" rel="noopener noreferrer">Get an API key in Printine Developer Center ↗</a></p>
    <PrintineConnection />
    <div className="settings-related"><span>Fulfillment updates</span><p>Configure order notifications in <Link href="/admin/settings/webhooks">Webhooks</Link>, or review received events in <Link href="/admin/settings/webhooks/logs">Webhook logs</Link>.</p></div>
  </section>;
}
