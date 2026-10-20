"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { adminRequest } from "@/lib/admin/auth-client";
import { notifyOrderCountsChanged } from "@/lib/admin/order-counts";
import { fulfillmentMoney, type PaymentReview, type PaymentResult } from "@/lib/printine-payments";
import styles from "./PrintinePaymentDialog.module.css";

type Progress = { state: PaymentResult["state"] | "queued" | "paying"; error?: string };
type Props = { orderIds: string[]; fulfillmentOrderId?: string; onClose: () => void; onPaid?: () => void };

export default function PrintinePaymentDialog({ orderIds, fulfillmentOrderId, onClose, onPaid }: Props) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null), paying = useRef(false), mounted = useRef(true);
  const [phase, setPhase] = useState<"reviewing" | "review" | "paying" | "results">("reviewing");
  const [items, setItems] = useState<PaymentReview[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [error, setError] = useState("");
  const selection = JSON.stringify({ orderIds, ...(fulfillmentOrderId ? { fulfillmentOrderId } : {}) });
  const requestReview = useCallback((signal?: AbortSignal) => adminRequest<{ items: PaymentReview[] }>("/orders/printine-payments", {
    method: "POST", signal, body: JSON.stringify({ action: "review", ...JSON.parse(selection) }),
  }), [selection]);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    void requestReview(controller.signal).then(result => {
      if (!controller.signal.aborted) { setItems(result.items); setPhase("review"); }
    }).catch(cause => {
      if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : "The quotes could not be loaded."); setPhase("review"); }
    });
    return () => { mounted.current = false; controller.abort(); };
  }, [requestReview]);

  async function retryReview() {
    if (paying.current || phase === "reviewing") return;
    setPhase("reviewing"); setError("");
    try { const result = await requestReview(); if (mounted.current) { setItems(result.items); setPhase("review"); } }
    catch (cause) { if (mounted.current) { setError(cause instanceof Error ? cause.message : "The quotes could not be loaded."); setPhase("review"); } }
  }

  async function pay(candidates: PaymentReview[]) {
    if (paying.current || !candidates.length) return;
    paying.current = true; setPhase("paying"); setError("");
    setProgress(current => ({ ...current, ...Object.fromEntries(candidates.map(item => [item.intentId!, { state: "queued" as const }])) }));
    let next = 0, succeeded = 0;
    const update = (id: string, value: Progress) => { if (mounted.current) setProgress(current => ({ ...current, [id]: value })); };
    async function work() {
      while (next < candidates.length) {
        const item = candidates[next++], intentId = item.intentId!;
        update(intentId, { state: "paying" });
        try {
          const result = await adminRequest<PaymentResult>("/orders/printine-payments", { method: "POST", body: JSON.stringify({ action: "pay", intentId }) });
          if (result.intentId !== intentId || !["succeeded", "failed", "unknown"].includes(result.state)) throw new Error("The payment response could not be verified. Retry the same payment to reconcile it.");
          if (result.state === "succeeded") succeeded++;
          update(intentId, { state: result.state, error: result.error });
        } catch (cause) {
          const status = (cause as { status?: number })?.status;
          const state = typeof status === "number" && status >= 400 && status < 500 && ![408, 429].includes(status) ? "failed" : "unknown";
          update(intentId, { state, error: cause instanceof Error ? cause.message : "The payment could not be confirmed." });
        }
      }
    }
    try { await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, work)); }
    finally {
      paying.current = false;
      if (mounted.current) {
        setPhase("results");
        if (succeeded) { notifyOrderCountsChanged(); router.refresh(); onPaid?.(); }
      }
    }
  }

  const payable = items.filter(item => item.intentId && item.quote && !item.error);
  const hasResume = payable.some(item => item.resume);
  const allResume = payable.length > 0 && payable.every(item => item.resume);
  const confirmationLabel = allResume ? `Resume ${payable.length} reviewed ${payable.length === 1 ? "payment" : "payments"}`
    : hasResume ? "Confirm / reconcile payments" : `Confirm pay ${payable.length === 1 ? "Printine" : `${payable.length} payments`}`;
  const retryable = payable.filter(item => progress[item.intentId!]?.state === "failed" || progress[item.intentId!]?.state === "unknown");
  const totals = new Map<string, number>();
  for (const item of payable) totals.set(item.quote!.currency, (totals.get(item.quote!.currency) ?? 0) + item.quote!.amount_minor);
  const settled = Object.values(progress).filter(item => !["queued", "paying"].includes(item.state)).length;
  const successful = Object.values(progress).filter(item => item.state === "succeeded").length;
  const unknown = Object.values(progress).some(item => item.state === "unknown");
  const busy = phase === "paying";
  function close() { if (!paying.current) onClose(); }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="printine-payment-heading" onCancel={event => { event.preventDefault(); close(); }}>
    <header className={styles.head}>
      <div><span className={styles.eyebrow}>SANDBOX TEST BALANCE</span><h2 id="printine-payment-heading">Review Printine payments</h2></div>
      <button type="button" className={styles.close} aria-label="Close payment review" disabled={busy} onClick={close}>×</button>
    </header>
    <div className={styles.body}>
      <p className={styles.notice}>These payments use your Printine Sandbox test balance to pay for fulfillment. Customers are not charged by this demo.</p>
      {phase === "reviewing" ? <div role="status" aria-busy="true"><p>Loading current Printine quotes for {orderIds.length} selected {orderIds.length === 1 ? "order" : "orders"}…</p>{[0, 1, 2].map(index => <div key={index} className={styles.skeleton} aria-hidden="true" />)}</div> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {phase !== "reviewing" && !items.length && !error ? <p>No Printine fulfillment orders are available for this selection.</p> : null}
      {phase === "paying" || phase === "results" ? <div role="status" className={styles.progress}>
        <strong>{busy ? "Confirming payments…" : "Payment results"}</strong><span>{settled} of {payable.length} processed · {successful} paid</span>
        <progress max={Math.max(1, payable.length)} value={settled} aria-label="Payment progress" />
      </div> : null}
      {items.map((item, index) => {
        const result = item.intentId ? progress[item.intentId] : undefined;
        return <article className={styles.card} key={item.fulfillmentOrderId || `${item.orderId}:${index}`}>
          <div className={styles.cardHead}><div><strong>#{item.orderNo}</strong>{item.reference ? <small>{item.reference}</small> : null}</div>{item.quote ? <strong>{fulfillmentMoney(item.quote.amount_minor, item.quote.currency)}</strong> : null}</div>
          {item.error ? <p className={styles.error}>{item.error}</p> : null}
          {item.resume ? <p className={styles.notice}>Earlier confirmation outcome unknown. Resume this reviewed payment to reconcile the original request.</p> : null}
          {item.quote ? <details open={items.length === 1} className={styles.quote}><summary>Fulfillment quote details</summary><dl>
            {item.quote.items.map((line, lineIndex) => <div key={`${line.item_id}:${lineIndex}`}><dt>Item {lineIndex + 1} · {line.quantity} × {fulfillmentMoney(line.unit_amount_minor, item.quote!.currency)}</dt><dd>{fulfillmentMoney(line.quantity * line.unit_amount_minor, item.quote!.currency)}</dd></div>)}
            <div><dt>Shipping</dt><dd>{fulfillmentMoney(item.quote.shipping_minor, item.quote.currency)}</dd></div>
            <div><dt>Other charges</dt><dd>{fulfillmentMoney(item.quote.other_minor, item.quote.currency)}</dd></div>
            <div className={styles.quoteTotal}><dt>Total</dt><dd>{fulfillmentMoney(item.quote.amount_minor, item.quote.currency)}</dd></div>
          </dl></details> : null}
          {result ? <p className={result.state === "succeeded" ? styles.success : result.state === "failed" || result.state === "unknown" ? styles.error : styles.result}>
            <strong>{{ queued: "Waiting", paying: "Confirming…", succeeded: "Paid to Printine · Sandbox", failed: "Payment failed", unknown: "Payment not confirmed" }[result.state]}</strong>{result.error ? <span>{result.error}</span> : null}
          </p> : null}
          {(result?.state === "failed" || result?.state === "unknown") && !busy ? <button type="button" className="btn" onClick={() => void pay([item])}>{result.state === "unknown" ? "Retry same payment to reconcile" : "Retry this payment"}</button> : null}
        </article>;
      })}
      {phase === "review" && payable.length ? <div className={styles.totals}><strong>{allResume ? `Resume ${payable.length} reviewed ${payable.length === 1 ? "payment" : "payments"}` : hasResume ? `Confirm / reconcile ${payable.length} payments` : `Confirm ${payable.length} ${payable.length === 1 ? "payment" : "payments"}`}</strong>{[...totals].map(([currency, amount]) => <span key={currency}>{currency}<b>{fulfillmentMoney(amount, currency)}</b></span>)}</div> : null}
      {unknown ? <p className={styles.notice}>A payment result is uncertain. Retry the same reviewed request here to reconcile it; a successful payment will not be charged again.</p> : null}
    </div>
    <footer className={styles.foot}>
      <button type="button" className="btn" disabled={busy} onClick={close}>{phase === "results" ? "Done" : "Cancel"}</button>
      {phase === "review" && error ? <button type="button" className="btn" onClick={() => void retryReview()}>Retry loading quotes</button> : null}
      {phase === "review" && payable.length ? <button type="button" className="btn primary" onClick={() => void pay(payable)}>{confirmationLabel}</button> : null}
      {phase === "results" && retryable.length > 1 ? <button type="button" className="btn primary" onClick={() => void pay(retryable)}>Retry {retryable.length} unresolved payments</button> : null}
      {busy ? <span role="status">Please keep this review open while payments finish.</span> : null}
    </footer>
  </dialog>;
}
