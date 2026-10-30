"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { clearCart, refreshAccountCart, useStore } from "@/lib/store";
import { STRIPE_PENDING_KEY } from "@/lib/checkout-payment";

type View = { kind: "confirming" } | { kind: "processing" | "paid"; orderNo: string } | { kind: "failed"; message: string };
const ATTEMPTS = 6;

export default function CheckoutCompletePage() {
  const router = useRouter();
  const { auth, authReady } = useStore();
  const [view, setView] = useState<View>({ kind: "confirming" });
  const started = useRef(false);

  useEffect(() => {
    if (!authReady || started.current) return;
    started.current = true;
    const sessionId = new URLSearchParams(window.location.search).get("session_id") ?? "";
    let timer = 0;
    const confirm = async (attempt: number) => {
      try {
        if (!sessionId) throw new Error("This payment link is incomplete. Check your orders or return to checkout.");
        const response = await fetch("/api/store/checkout/stripe/confirm", { method: "POST", cache: "no-store",
          headers: { "Content-Type": "application/json", "x-printine-request": "1" }, body: JSON.stringify({ sessionId }) });
        const result = await response.json() as { orderNo?: string; paymentStatus?: string; error?: string };
        if (!response.ok || !result.orderNo) throw new Error(result.error || "We couldn’t confirm this payment.");
        if (result.paymentStatus === "paid") {
          let pending: { orderNo?: string; accessToken?: string } = {};
          try { pending = JSON.parse(sessionStorage.getItem(STRIPE_PENDING_KEY) ?? "{}") as typeof pending; } catch {}
          const sameCheckout = pending?.orderNo === result.orderNo && typeof pending?.accessToken === "string" && pending.accessToken.length > 0;
          if (auth) await refreshAccountCart().catch(() => {}); else if (sameCheckout) await clearCart();
          if (sameCheckout) sessionStorage.removeItem(STRIPE_PENDING_KEY);
          if (sameCheckout) router.replace(`/orders/${result.orderNo}?access_token=${pending.accessToken}`);
          else if (auth) router.replace(`/orders/${result.orderNo}`);
          else setView({ kind: "paid", orderNo: result.orderNo });
          return;
        }
        if (result.paymentStatus === "expired") { setView({ kind: "failed", message: "This payment didn’t go through and the order wasn’t placed. Your bag is still saved." }); return; }
        if (attempt + 1 >= ATTEMPTS) { setView({ kind: "processing", orderNo: result.orderNo }); return; }
        timer = window.setTimeout(() => void confirm(attempt + 1), 2000);
      } catch (cause) {
        setView({ kind: "failed", message: cause instanceof Error ? cause.message : "We couldn’t confirm this payment." });
      }
    };
    void confirm(0);
    return () => window.clearTimeout(timer);
  }, [authReady, auth, router]);

  return <main className="order-confirmation"><div className="w order-confirmation__state">
    <span className="order-confirmation__eyebrow">Stripe test payment</span>
    {view.kind === "confirming" ? <><h1>Confirming your payment…</h1><p><span className="checkout-delivery__spinner" aria-hidden="true" /> Checking with Stripe. This only takes a moment.</p></> : null}
    {view.kind === "paid" ? <><h1>Payment received</h1><p>Order {view.orderNo} is paid. Use the confirmation email address and order number to find it again.</p>
      <Link className="order-confirmation__button order-confirmation__button--primary" href="/track-order">Find your order <ArrowRight size={17} /></Link></> : null}
    {view.kind === "processing" ? <><h1>Payment is processing</h1><p>Stripe hasn’t finished confirming the payment for order {view.orderNo}. We’ll start production once it’s confirmed.</p>
      <Link className="order-confirmation__button order-confirmation__button--primary" href="/track-order">Check order status <ArrowRight size={17} /></Link></> : null}
    {view.kind === "failed" ? <><h1>Payment not completed</h1><p>{view.message}</p>
      <Link className="order-confirmation__button order-confirmation__button--primary" href="/checkout">Return to checkout <ArrowRight size={17} /></Link></> : null}
  </div></main>;
}
