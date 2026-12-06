"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { adminRequest } from "@/lib/admin/auth-client";
import { refreshSidebarWalletBalance } from "@/lib/admin/sidebar-wallet";
import { notifyOrderCountsChanged } from "@/lib/admin/order-counts";
import { fulfillmentMoney, isUnifiedPaymentQuote, paymentQuoteAmount, type PaymentReview, type PaymentResult } from "@/lib/printine-payments";
import styles from "./PrintinePaymentDialog.module.css";

type Progress = { state: PaymentResult["state"] | "queued" | "paying"; error?: string };
type Props = { orderIds: string[]; fulfillmentOrderId?: string; onClose: () => void; onPaid?: () => void };

export default function PrintinePaymentDialog({ orderIds, fulfillmentOrderId, onClose, onPaid }: Props) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null), paying = useRef(false), mounted = useRef(true);
  const [phase, setPhase] = useState<"reviewing" | "review" | "authorizing" | "paying" | "results">("reviewing");
  const [items, setItems] = useState<PaymentReview[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [error, setError] = useState("");
  const [requoteBusy, setRequoteBusy] = useState<string | null>(null);
  const [requotes, setRequotes] = useState<Record<string, string>>({});
  const [protection, setProtection] = useState({ required: false, enrolled: false });
  const [verificationCode, setVerificationCode] = useState("");
  const selection = JSON.stringify({ orderIds, ...(fulfillmentOrderId ? { fulfillmentOrderId } : {}) });
  const requestReview = useCallback((signal?: AbortSignal) => adminRequest<{ items: PaymentReview[]; protection?: { required: boolean; enrolled: boolean } }>("/orders/printine-payments", {
    method: "POST", signal, body: JSON.stringify({ action: "review", ...JSON.parse(selection) }),
  }), [selection]);

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    void requestReview(controller.signal).then(result => {
      if (!controller.signal.aborted) { setItems(result.items); setProtection(result.protection ?? { required: false, enrolled: false }); setPhase("review"); }
    }).catch(cause => {
      if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : "The quotes could not be loaded."); setPhase("review"); }
    });
    return () => { mounted.current = false; controller.abort(); };
  }, [requestReview]);

  async function retryReview() {
    if (paying.current || phase === "reviewing") return;
    setPhase("reviewing"); setError("");
    try { const result = await requestReview(); if (mounted.current) { setItems(result.items); setProtection(result.protection ?? { required: false, enrolled: false }); setPhase("review"); } }
    catch (cause) { if (mounted.current) { setError(cause instanceof Error ? cause.message : "The quotes could not be loaded."); setPhase("review"); } }
  }

  async function requestRequote(item: PaymentReview) {
    if (!item.expiredQuoteId || requoteBusy || paying.current) return;
    const id = item.fulfillmentOrderId;
    setRequoteBusy(id);
    setError("");
    try {
      const result = await adminRequest<{ status: "pending" | "fulfilled" }>("/orders/printine-payments", {
        method: "POST", body: JSON.stringify({ action: "requote", orderId: item.orderId, fulfillmentOrderId: id, quoteId: item.expiredQuoteId }),
      });
      if (result.status !== "pending" && result.status !== "fulfilled") throw new Error("The result could not be verified. Try requesting the same quote again.");
      if (mounted.current) setRequotes(current => ({ ...current, [id]: result.status === "fulfilled" ? "Updated quote ready. Reload quotes to review it." : "New quote requested. Reload quotes later to check for the update." }));
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "The request could not be confirmed. Retry the same request.");
    } finally {
      if (mounted.current) setRequoteBusy(null);
    }
  }

  async function pay(candidates: PaymentReview[]) {
    if (paying.current || requoteBusy || !candidates.length) return;
    if (protection.required && (!protection.enrolled || !/^\d{6}$/.test(verificationCode))) return;
    paying.current = true; setError("");
    const grants = new Map<string, string>();
    if (protection.required) {
      setPhase("authorizing");
      try {
        const result = await adminRequest<{ authorizations: { intentId: string; token: string }[] }>("/orders/printine-payments", { method: "POST", body: JSON.stringify({ action: "authorize", intentIds: candidates.map(item => item.intentId), code: verificationCode }) });
        setVerificationCode("");
        if (!Array.isArray(result.authorizations) || result.authorizations.length !== candidates.length) throw new Error("Payment authorization could not be verified. Try a new code.");
        for (const grant of result.authorizations) {
          if (!candidates.some(item => item.intentId === grant.intentId) || grants.has(grant.intentId) || typeof grant.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(grant.token)) throw new Error("Payment authorization could not be verified. Try a new code.");
          grants.set(grant.intentId, grant.token);
        }
        if (!mounted.current) { paying.current = false; return; }
      } catch (cause) {
        paying.current = false;
        if (mounted.current) { setVerificationCode(""); setError(cause instanceof Error ? cause.message : "Payment verification failed."); setPhase(phase === "results" ? "results" : "review"); }
        return;
      }
    }
    setPhase("paying");
    setProgress(current => ({ ...current, ...Object.fromEntries(candidates.map(item => [item.intentId!, { state: "queued" as const }])) }));
    let next = 0, succeeded = 0;
    const update = (id: string, value: Progress) => { if (mounted.current) setProgress(current => ({ ...current, [id]: value })); };
    async function work() {
      while (next < candidates.length) {
        const item = candidates[next++], intentId = item.intentId!;
        update(intentId, { state: "paying" });
        try {
          const result = await adminRequest<PaymentResult>("/orders/printine-payments", { method: "POST", body: JSON.stringify({ action: "pay", intentId, ...(item.quote && isUnifiedPaymentQuote(item.quote) ? { acceptedQuote: true } : {}), ...(grants.has(intentId) ? { authorizationToken: grants.get(intentId) } : {}) }) });
          if (result.intentId !== intentId || !["succeeded", "failed", "unknown"].includes(result.state)) throw new Error("The payment response could not be verified. Retry the same payment to reconcile it.");
          if (result.state === "succeeded") succeeded++;
          update(intentId, { state: result.state, error: result.error });
        } catch (cause) {
          const status = (cause as { status?: number })?.status;
          if (status === 403 && cause instanceof Error && /verification|authenticator|authorization/i.test(cause.message) && mounted.current) setProtection(current => ({ ...current, required: true }));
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
        if (succeeded) { refreshSidebarWalletBalance(); notifyOrderCountsChanged(); router.refresh(); onPaid?.(); }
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
  for (const item of payable) totals.set(item.quote!.currency, (totals.get(item.quote!.currency) ?? 0) + paymentQuoteAmount(item.quote!));
  const settled = Object.values(progress).filter(item => !["queued", "paying"].includes(item.state)).length;
  const successful = Object.values(progress).filter(item => item.state === "succeeded").length;
  const unknown = Object.values(progress).some(item => item.state === "unknown");
  const busy = phase === "paying" || phase === "authorizing";
  const needsCode = protection.required && (!protection.enrolled || !/^\d{6}$/.test(verificationCode));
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
      {phase === "authorizing" ? <p className={styles.notice} role="status">Verifying the selected payments…</p> : null}
      {phase === "paying" || phase === "results" ? <div role="status" className={styles.progress}>
        <strong>{busy ? "Confirming payments…" : "Payment results"}</strong><span>{settled} of {payable.length} processed · {successful} paid</span>
        <progress max={Math.max(1, payable.length)} value={settled} aria-label="Payment progress" />
      </div> : null}
      {items.map((item, index) => {
        const result = item.intentId ? progress[item.intentId] : undefined;
        return <article className={styles.card} key={item.fulfillmentOrderId || `${item.orderId}:${index}`}>
          <div className={styles.cardHead}><div><strong>#{item.orderNo}</strong>{item.reference ? <small>{item.reference}</small> : null}</div>{item.quote ? <strong>{fulfillmentMoney(paymentQuoteAmount(item.quote), item.quote.currency)}</strong> : null}</div>
          {item.error && !requotes[item.fulfillmentOrderId] ? <p className={styles.error}>{item.error}</p> : null}
          {item.expiredQuoteId && phase === "review" && !requotes[item.fulfillmentOrderId] ? <button type="button" className="btn" disabled={Boolean(requoteBusy)} onClick={() => void requestRequote(item)}>{requoteBusy === item.fulfillmentOrderId ? "Requesting…" : "Request a new quote"}</button> : null}
          {item.expiredQuoteId && requotes[item.fulfillmentOrderId] ? <p role="status">{requotes[item.fulfillmentOrderId]}</p> : null}
          {item.resume ? <p className={styles.notice}>Earlier confirmation outcome unknown. Resume this reviewed payment to reconcile the original request.</p> : null}
          {item.quote ? <details open={items.length === 1} className={styles.quote}><summary>Fulfillment quote details</summary><dl>
            {isUnifiedPaymentQuote(item.quote) ? <>
              <div><dt>Products</dt><dd>{fulfillmentMoney(item.quote.totals.products_minor, "CNY")}</dd></div>
              <div><dt>Shipping</dt><dd>{fulfillmentMoney(item.quote.totals.shipping_sell_minor, "CNY")}</dd></div>
              <div><dt>Customs duty prepaid</dt><dd>{fulfillmentMoney(item.quote.totals.duty_prepaid_minor, "CNY")}</dd></div>
              <div><dt>Customs handling prepaid</dt><dd>{fulfillmentMoney(item.quote.totals.handling_prepaid_minor, "CNY")}</dd></div>
            </> : <>
              {item.quote.items.map((line, lineIndex) => <div key={`${line.item_id}:${lineIndex}`}><dt>Item {lineIndex + 1} · {line.quantity} × {fulfillmentMoney(line.unit_amount_minor, item.quote!.currency)}</dt><dd>{fulfillmentMoney(line.quantity * line.unit_amount_minor, item.quote!.currency)}</dd></div>)}
              <div><dt>Shipping</dt><dd>{fulfillmentMoney(item.quote.shipping_minor, item.quote.currency)}</dd></div>
              <div><dt>Other charges</dt><dd>{fulfillmentMoney(item.quote.other_minor, item.quote.currency)}</dd></div>
            </>}
            <div className={styles.quoteTotal}><dt>Total</dt><dd>{fulfillmentMoney(paymentQuoteAmount(item.quote), item.quote.currency)}</dd></div>
          </dl>{isUnifiedPaymentQuote(item.quote) ? <>
            <p>Published {item.quote.published_at} · Valid until {item.quote.expires_at}. A changed or expired quote requires a new review and confirmation.</p>
            <p>Fulfillment and tax amounts in CNY. VAT and IOSS filing are excluded.</p>
            {item.quote.parcels.map(parcel => <div key={parcel.parcel_id} className={styles.taxDetails}>
              <strong>Parcel {parcel.parcel_id}</strong>
              {parcel.fees.map(fee => <p key={fee.fee_type}>{fee.fee_type === "duty" ? "Customs duty" : "Customs handling"}: {fee.responsibility === "included" ? fee.estimated_cny_minor === null ? "Included · amount not calculated" : "Included" : fee.responsibility === "recipient" ? "Recipient pays" : fee.responsibility === "not_applicable" ? "Not applicable" : "Printine prepaid"}{fee.estimated_cny_minor !== null ? ` · ${fulfillmentMoney(fee.estimated_cny_minor, "CNY")}` : ""}</p>)}
            </div>)}
          </> : typeof item.quote.expires_at === "string" && Number.isFinite(Date.parse(item.quote.expires_at)) ?
            <p>Valid until <time dateTime={item.quote.expires_at}>{item.quote.expires_at}</time>.</p> : null}</details> : null}
          {result ? <p className={result.state === "succeeded" ? styles.success : result.state === "failed" || result.state === "unknown" ? styles.error : styles.result}>
            <strong>{{ queued: "Waiting", paying: "Confirming…", succeeded: "Paid to Printine · Sandbox", failed: "Payment failed", unknown: "Payment not confirmed" }[result.state]}</strong>{result.error ? <span>{result.error}</span> : null}
          </p> : null}
          {(result?.state === "failed" || result?.state === "unknown") && !busy ? <button type="button" className="btn" disabled={needsCode} onClick={() => void pay([item])}>{result.state === "unknown" ? "Retry same payment to reconcile" : "Retry this payment"}</button> : null}
        </article>;
      })}
      {phase === "review" && payable.length ? <div className={styles.totals}><strong>{allResume ? `Resume ${payable.length} reviewed ${payable.length === 1 ? "payment" : "payments"}` : hasResume ? `Confirm / reconcile ${payable.length} payments` : `Confirm ${payable.length} ${payable.length === 1 ? "payment" : "payments"}`}</strong>{[...totals].map(([currency, amount]) => <span key={currency}>{currency}<b>{fulfillmentMoney(amount, currency)}</b></span>)}</div> : null}
      {protection.required && phase !== "reviewing" ? <section className={styles.verification} aria-label="Payment verification">
        <strong>Authenticator verification required</strong>
        {protection.enrolled ? <>
          <p>Enter a fresh six-digit authenticator code to authorize only these reviewed orders, amounts and currencies. Each authorization expires after three minutes and can be used once. Retries need a new code.</p>
          <label htmlFor="payment-verification-code">Authenticator code</label>
          <input id="payment-verification-code" name="payment-verification-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={verificationCode} disabled={busy} onChange={event => setVerificationCode(event.target.value.replace(/[^0-9]/g, ""))} placeholder="000000" />
        </> : <p>Set up your authenticator in <Link href="/admin/settings/payment-2fa">Settings → Printine Payment 2FA</Link> before making a protected payment. Then reload this review.</p>}
      </section> : null}
      {unknown ? <p className={styles.notice}>A payment result is uncertain. Retry the same reviewed request here to reconcile it; a successful payment will not be charged again.</p> : null}
    </div>
    <footer className={styles.foot}>
      <button type="button" className="btn" disabled={busy} onClick={close}>{phase === "results" ? "Done" : "Cancel"}</button>
      {phase === "review" && (error || items.some(item => item.expiredQuoteId)) ? <button type="button" className="btn" disabled={Boolean(requoteBusy)} onClick={() => void retryReview()}>Reload quotes</button> : null}
      {phase === "results" && retryable.some(item => progress[item.intentId!]?.state === "failed") ? <button type="button" className="btn" onClick={() => void retryReview()}>Reload quotes for confirmation</button> : null}
      {phase === "review" && payable.length ? <button type="button" className="btn primary" disabled={needsCode || Boolean(requoteBusy)} onClick={() => void pay(payable)}>{confirmationLabel}</button> : null}
      {phase === "results" && retryable.length > 1 ? <button type="button" className="btn primary" disabled={needsCode} onClick={() => void pay(retryable)}>Retry {retryable.length} unresolved payments</button> : null}
      {busy ? <span role="status">Please keep this review open while payments finish.</span> : null}
    </footer>
  </dialog>;
}
