"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown, Clock3, FlaskConical, Package, RefreshCw } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import { readPrintineShipments, readPrintineShippingSummary, type PrintineShipment, type PrintineShippingSummary } from "@/lib/printine-shipments";
import PrintineOrderChanges from "@/components/admin/PrintineOrderChanges";
import { readPrintineFunding, printineFundingLabels } from "@/lib/printine-funding";
import PrintinePaymentDialog from "@/components/admin/PrintinePaymentDialog";
type Fulfillment = {
    state: string;
    environment: string;
    printineOrderId: string | null;
    status: string | null;
    version: number;
    error: string | null;
    sourceAssetsArchived?: boolean;
    receipt: {
        carrier?: string;
        tracking_number?: string;
        shipments?: PrintineShipment[];
        shipping_summary?: PrintineShippingSummary;
    } | null;
};
export default function PrintineFulfillment({ orderId, fulfillmentOrderId, externalOrderId, requiredAppId, requiredEnvironment, connectedAppId, connectedEnvironment, items, canPay = false }: {
    orderId: string;
    fulfillmentOrderId: string;
    externalOrderId: string | null;
    requiredAppId: string | null;
    requiredEnvironment: string | null;
    connectedAppId: string | null;
    connectedEnvironment: string | null;
    items: { title: string; quantity: number; index: number }[];
    canPay?: boolean;
}) {
    const connectionMatches = Boolean(requiredAppId && connectedAppId === requiredAppId && connectedEnvironment === requiredEnvironment);
    const [data, setData] = useState<Fulfillment | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
    const [paymentOpen, setPaymentOpen] = useState(false);
    const load = useCallback(async () => { try {
        const response = await adminRequest<{
            fulfillment: Fulfillment | null;
        }>("/orders/" + orderId + "/printine?fulfillmentOrderId=" + encodeURIComponent(fulfillmentOrderId));
        setData(response.fulfillment);
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not read fulfillment.");
    } }, [orderId, fulfillmentOrderId]);
    useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 10000); return () => window.clearInterval(timer); }, [load]);
    async function action(action: "submit" | "sync") { setBusy(true); setError(""); try {
        const response = await adminRequest<{
            fulfillment: Fulfillment;
        }>("/orders/" + orderId + "/printine", { method: "POST", body: JSON.stringify({ action, fulfillmentOrderId }) });
        setData(response.fulfillment);
    }
    catch (cause) {
        setError(cause instanceof Error ? cause.message : "Fulfillment request failed.");
        await load();
    }
    finally {
        setBusy(false);
    } }
    const shipments = readPrintineShipments(data?.receipt), summary = readPrintineShippingSummary(data?.receipt);
    const funding = readPrintineFunding(data?.receipt);
    const manualWaiting = funding?.mode === "manual" && !["captured", "voided"].includes(funding.status);
    const progressLabel = data?.status === "exception" ? "Needs attention" : summary?.status === "partially_shipped" ? "Partially shipped" : summary?.status === "partially_delivered" ? "Partially delivered" : data?.status === "created" && manualWaiting ? "Awaiting Printine payment" : data?.status || data?.state;
    const statusLabel = progressLabel ? ({ production: "In production", fulfillment: "Preparing shipment" }[progressLabel] || progressLabel.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase())) : "Not submitted";
    const statusTone = ["exception", "failed"].includes(data?.status || data?.state || "") ? "attention" : ["shipped", "delivered"].includes(progressLabel || "") ? "success" : progressLabel === "cancelled" || !data ? "neutral" : "progress";
    return <section className="box fulfillment-assignment printine-fulfillment" aria-label="Printine fulfillment">
      <div className="printine-fulfillment__head">
        <div className="printine-fulfillment__identity">
          <span className="printine-fulfillment__icon" aria-hidden="true"><Package size={20} /></span>
          <div><h3>Printine fulfillment</h3>{externalOrderId ? <span className="printine-fulfillment__reference">{externalOrderId}</span> : null}</div>
        </div>
        <span className={`printine-fulfillment__status printine-fulfillment__status--${statusTone}`}><i aria-hidden="true" />{statusLabel}</span>
      </div>

      <div className="printine-fulfillment__sandbox"><FlaskConical size={14} aria-hidden="true" /><span>Sandbox · simulated funds only, no real payment or DSFulfill execution</span></div>
      {funding ? <div className="fulfillment-assignment__notice" role="status"><strong>{printineFundingLabels[funding.status]}{funding.review_required ? " · Finance review required" : ""}</strong>{manualWaiting ? <p>Review the current fulfillment quote, then confirm payment from your Printine Sandbox test balance to start production.</p> : ["awaiting_quote", "awaiting_funds", "reserved"].includes(funding.status) ? <p>This order uses the automatic funding workflow. Its existing funding must be reconciled with Printine; another manual payment is unavailable.</p> : null}{funding.required_minor != null ? <p>Sandbox fulfillment quote: {funding.currency} {(funding.required_minor / 100).toFixed(2)}</p> : null}</div> : null}
      <div className="fulfillment-assignment__items">{items.map((item, index) => <div key={index}><span>{item.title}</span><b>× {item.quantity}</b></div>)}</div>

      {data ? <>
        {summary ? <dl className="printine-fulfillment__progress" aria-label="Shipping progress">
          <div><dt>Shipped</dt><dd>{summary.shipped_quantity}<span> / {summary.total_quantity}</span></dd></div>
          <div><dt>Remaining</dt><dd>{summary.remaining_quantity}</dd></div>
          <div><dt>Delivered</dt><dd>{summary.delivered_quantity}</dd></div>
        </dl> : null}
        {shipments.length ? <div className="printine-fulfillment__shipments">{shipments.map(shipment => <details key={shipment.id}>
          <summary><span>Package {shipment.sequence}</span><span className="printine-fulfillment__parcel-status">{shipment.status}</span><ChevronDown size={14} aria-hidden="true" /></summary>
          <dl><div><dt>Carrier</dt><dd>{shipment.carrier}</dd></div><div><dt>Tracking number</dt><dd>{shipment.tracking_number}</dd></div></dl>
          <p>{shipment.items.reduce((count, item) => count + item.quantity, 0)} item(s) · {shipment.legacy ? "Historical whole-order tracking" : "Independently tracked parcel"}</p>
        </details>)}</div> : data.receipt?.tracking_number ? <div className="printine-fulfillment__tracking"><span>{data.receipt.carrier}</span><strong>{data.receipt.tracking_number}</strong></div> : null}

        <details className="printine-fulfillment__details">
          <summary><span className={`printine-fulfillment__archive${data.sourceAssetsArchived ? " printine-fulfillment__archive--ready" : ""}`}>
            {data.sourceAssetsArchived ? <CheckCircle2 size={15} aria-hidden="true" /> : <Clock3 size={15} aria-hidden="true" />}
            {data.sourceAssetsArchived ? "Artworks archived" : "Artwork archive pending"}
          </span><span className="printine-fulfillment__details-label">Details<ChevronDown size={14} aria-hidden="true" /></span></summary>
          <dl><div><dt>Printine order ID</dt><dd>{data.printineOrderId ? <code>{data.printineOrderId}</code> : "Not accepted by Printine yet."}</dd></div><div><dt>Version</dt><dd>{data.version}</dd></div></dl>
          <p>{data.sourceAssetsArchived ? "Original artworks archived with Printine." : "Sync fulfillment to check Printine artwork archive status."}</p>
        </details>
        {data.error && connectionMatches ? <p className="printine-fulfillment__error" role="alert">{data.error}</p> : null}
      </> : <p className="printine-fulfillment__empty">This POD fulfillment order has not been submitted to Printine.</p>}

      {!connectionMatches && <div className="fulfillment-assignment__notice" role="status"><strong>This order belongs to a different Printine App.</strong><p>Order App: {requiredAppId || "Unknown"} ({requiredEnvironment || "unknown"}). Connected App: {connectedAppId || "None"} ({connectedEnvironment || "unknown"}). The saved design and request cannot be reassigned. Reconnect the order’s original App on the configured Gateway to retry it.</p><Link className="btn" href="/admin/settings">View Printine connection</Link></div>}
      {connectionMatches ? <div className="printine-fulfillment__actions">
        {canPay && data?.printineOrderId && manualWaiting ? <button className="btn primary" disabled={busy} onClick={() => setPaymentOpen(true)}>Review Printine payment</button> : null}
        {!data?.printineOrderId ? <button className="btn primary" disabled={busy} onClick={() => void action("submit")}>{busy ? "Submitting…" : data ? "Retry Printine request" : "Request Sandbox fulfillment"}</button> : <><span>Update status, artworks and prices</span><button className="btn" disabled={busy} onClick={() => void action("sync")}><RefreshCw size={14} aria-hidden="true" />{busy ? "Syncing…" : "Sync fulfillment"}</button></>}
      </div> : null}
      {data?.printineOrderId && connectionMatches ? <PrintineOrderChanges orderId={orderId} groupId={fulfillmentOrderId} remoteVersion={data.version} titles={Object.fromEntries(items.map(item => [String(item.index), item.title]))} /> : null}
      {error ? <p className="printine-fulfillment__error" role="alert">{error}</p> : null}
      {paymentOpen && canPay ? <PrintinePaymentDialog orderIds={[orderId]} fulfillmentOrderId={fulfillmentOrderId} onClose={() => setPaymentOpen(false)} onPaid={() => void load()} /> : null}
    </section>;
}
