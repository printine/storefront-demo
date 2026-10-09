"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, CirclePause, PackageCheck, Plus, Trash2, Truck, X } from "lucide-react";
import { HOLD_REASONS } from "@/lib/order-fulfillment-options";
import { notifyOrderCountsChanged } from "@/lib/admin/order-counts";
import type { FulfillmentAction, OrderFulfillment as FulfillmentState } from "@/lib/server/order-fulfillment";

type Mode = "fulfill" | "hold" | "release" | null;
type Props = { orderId: string; items: { title: string; quantity: number }[]; initialFulfillment: FulfillmentState; reviewRequired?: boolean };
const labels = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", fulfilled: "Fulfilled", delivered: "Delivered" } as const;

export default function OrderFulfillment({ orderId, items, initialFulfillment, reviewRequired = false }: Props) {
  const router = useRouter();
  const [fulfillment, setFulfillment] = useState(initialFulfillment);
  const [mode, setMode] = useState<Mode>(null);
  const [tracking, setTracking] = useState([{ number: "", carrier: "" }]);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [selectedHolds, setSelectedHolds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (mode && !dialog.open) dialog.showModal();
    if (!mode && dialog.open) dialog.close();
  }, [mode]);

  function open(nextMode: Exclude<Mode, null>) {
    setError("");
    if (nextMode === "fulfill") setTracking([{ number: "", carrier: "" }]);
    if (nextMode === "hold") { setReason(""); setDetail(""); }
    if (nextMode === "release") setSelectedHolds(fulfillment.holds.map((hold) => hold.id));
    setMode(nextMode);
  }

  async function submit(action: FulfillmentAction) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/fulfillment`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify(action),
      });
      const result = await response.json() as { fulfillment?: FulfillmentState; error?: string };
      if (!response.ok || !result.fulfillment) throw new Error(result.error || "Fulfillment could not be updated.");
      notifyOrderCountsChanged();
      setFulfillment(result.fulfillment); setMode(null); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Fulfillment could not be updated."); }
    finally { setBusy(false); }
  }

  function submitDialog(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "hold") void submit({ action: "hold", reason, detail });
    if (mode === "release") void submit({ action: "release", holdIds: selectedHolds });
    if (mode === "fulfill") {
      const rows = tracking.filter((row) => row.number.trim() || row.carrier.trim());
      void submit({ action: "fulfill", tracking: rows });
    }
  }

  const status = fulfillment.status;
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
  return <section className={`box order-fulfillment order-fulfillment--${status}`} aria-label="Manual fulfillment">
    <div className="order-fulfillment__head"><div className="order-fulfillment__title"><span className="order-fulfillment__icon" aria-hidden="true">{status === "on_hold" ? <CirclePause size={19} /> : status === "fulfilled" || status === "delivered" ? <PackageCheck size={19} /> : <Truck size={19} />}</span><div><h3>{labels[status]}</h3><small>Manual store fulfillment · {itemCount} {itemCount === 1 ? "item" : "items"}</small></div></div>
      <div className="order-fulfillment__actions">{status === "on_hold" ? <><button className="btn" type="button" onClick={() => open("hold")}>Add hold</button><button className="btn primary" type="button" onClick={() => open("release")}>Release holds</button></> : <>{status === "fulfilled" ? <button className="btn primary" type="button" disabled={busy} onClick={() => void submit({ action: "delivered" })}>Mark as delivered</button> : status !== "delivered" ? <button className="btn primary" type="button" onClick={() => open("fulfill")}>Mark as fulfilled</button> : null}<details className="order-fulfillment__menu"><summary className="btn" aria-label="More fulfillment actions"><ChevronDown size={16} aria-hidden="true" /></summary><div>{status === "unfulfilled" && <button type="button" disabled={busy} onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); void submit({ action: "in_progress" }); }}>Mark as in progress</button>}{status === "unfulfilled" || status === "in_progress" ? <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); open("hold"); }}>Mark as on hold</button> : null}{status !== "unfulfilled" && <button type="button" disabled={busy} onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); void submit({ action: "unfulfilled" }); }}>Mark as unfulfilled</button>}</div></details></>}</div>
    </div>
    <div className="fulfillment-assignment__items">{items.map((item, index) => <div key={index}><span>{item.title}</span><b>× {item.quantity}</b></div>)}</div>
    {reviewRequired && <p className="err">This older mixed order had an order-wide shipped status. Review these store items before marking their fulfillment.</p>}
    {status === "on_hold" ? <div className="order-fulfillment__holds">{fulfillment.holds.map((hold) => <div key={hold.id}><strong>Manual hold</strong><span>{hold.reason}</span>{hold.detail && <p>{hold.detail}</p>}</div>)}</div> : null}
    {status === "fulfilled" || status === "delivered" ? <div className="order-fulfillment__tracking">{fulfillment.tracking.length ? fulfillment.tracking.map((row) => <div key={row.id}><span>{row.carrier}</span><strong>{row.number}</strong></div>) : <p>Fulfilled without tracking information.</p>}</div> : <p className="order-fulfillment__summary">{status === "in_progress" ? "This order is being prepared by store staff." : status === "on_hold" ? "Release all holds to resume fulfillment." : "Ready for manual fulfillment."}</p>}
    <p className="order-fulfillment__disclaimer">This status does not submit a Printine production request or send a customer notification.</p>
    {error && !mode && <p className="err" role="alert">{error}</p>}
    <dialog className="order-fulfillment__dialog" ref={dialogRef} onClose={() => setMode(null)} aria-label={mode === "fulfill" ? "Mark order as fulfilled" : mode === "hold" ? "Add a fulfillment hold" : "Release fulfillment holds"}>
      {mode && <form onSubmit={submitDialog}>
        <div className="order-fulfillment__dialog-head"><h2>{mode === "fulfill" ? "Mark as fulfilled" : mode === "hold" ? "Add hold" : "Release holds"}</h2><button type="button" aria-label="Close" onClick={() => setMode(null)}><X size={19} /></button></div>
        <div className="order-fulfillment__dialog-body">
          {mode === "fulfill" && <><p>Add the tracking details for this order. You can add multiple shipments.</p><div className="order-fulfillment__tracking-rows">{tracking.map((row, index) => <div className="order-fulfillment__tracking-row" key={index}><label>Tracking number<input value={row.number} onChange={(event) => setTracking((current) => current.map((entry, at) => at === index ? { ...entry, number: event.target.value } : entry))} maxLength={120} placeholder="Tracking number" /></label><label>Shipping carrier<input list="order-shipping-carriers" value={row.carrier} onChange={(event) => setTracking((current) => current.map((entry, at) => at === index ? { ...entry, carrier: event.target.value } : entry))} maxLength={80} placeholder="Choose or enter carrier" /></label><button type="button" aria-label={`Remove tracking row ${index + 1}`} onClick={() => setTracking((current) => current.filter((_, at) => at !== index))}><Trash2 size={17} /></button></div>)}</div><datalist id="order-shipping-carriers"><option value="USPS" /><option value="UPS" /><option value="FedEx" /><option value="DHL" /><option value="Canada Post" /></datalist><button className="order-fulfillment__add" type="button" disabled={tracking.length >= 10} onClick={() => setTracking((current) => [...current, { number: "", carrier: "" }])}><Plus size={16} /> Add another tracking number</button></>}
          {mode === "hold" && <><p>Choose a reason before placing this order on hold.</p><label className="order-fulfillment__field">Hold reason<select value={reason} onChange={(event) => setReason(event.target.value)} required><option value="">Select a reason</option>{HOLD_REASONS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label><label className="order-fulfillment__field">Details {reason === "Other" ? "(required)" : "(optional)"}<textarea value={detail} onChange={(event) => setDetail(event.target.value)} maxLength={500} rows={3} required={reason === "Other"} placeholder="Add context for your team" /></label></>}
          {mode === "release" && <><p>Select the holds to release. Any remaining hold will keep the order on hold.</p><div className="order-fulfillment__release-list">{fulfillment.holds.map((hold) => <label key={hold.id}><input type="checkbox" checked={selectedHolds.includes(hold.id)} onChange={(event) => setSelectedHolds((current) => event.target.checked ? [...current, hold.id] : current.filter((id) => id !== hold.id))} /><span><strong>{hold.reason}</strong>{hold.detail && <small>{hold.detail}</small>}</span></label>)}</div></>}
          {error && <p className="err" role="alert">{error}</p>}
        </div>
        <div className="order-fulfillment__dialog-foot"><button className="btn" type="button" disabled={busy} onClick={() => setMode(null)}>Cancel</button><button className="btn primary" type="submit" disabled={busy || (mode === "release" && !selectedHolds.length)}>{busy ? "Saving…" : mode === "fulfill" ? "Mark as fulfilled" : mode === "hold" ? "Add hold" : "Release selected"}</button></div>
      </form>}
    </dialog>
  </section>;
}
