"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { InfoPage } from "@/components/InfoPage";
import { findGuestOrder } from "@/lib/store";

export default function TrackOrderPage() {
  const router = useRouter();
  const [orderNo, setOrderNo] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [error, setError] = useState("");

  function findOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const number = orderNo.trim().toUpperCase();
    const token = accessToken.trim();
    if (!findGuestOrder(number, token)) {
      setError("We couldn't find that demo order. Check the order number and access token.");
      return;
    }
    setError("");
    router.push(`/orders/${encodeURIComponent(number)}?access_token=${encodeURIComponent(token)}`);
  }

  return (
    <InfoPage eyebrow="Order help" title="Track your order" lead="Use your order number and access token to see the latest demo status.">
      <form className="track-form" onSubmit={findOrder}>
        <div className="field"><label htmlFor="track-number">Order number</label><input id="track-number" className="input" placeholder="e.g. P100129" value={orderNo} onChange={(event) => setOrderNo(event.target.value)} required /></div>
        <div className="field"><label htmlFor="track-token">Access token</label><input id="track-token" className="input" placeholder="From your order confirmation link" value={accessToken} onChange={(event) => setAccessToken(event.target.value)} required /></div>
        {error && <p className="err" role="alert">{error}</p>}
        <button className="btn dark" type="submit">Find my order ↗</button>
      </form>
      <div className="info-callout"><span>✳</span><div><strong>Try a demo order</strong><p>Use order <b>P100129</b> and access token <b>gst_demo_p100129</b> to preview an order in production.</p><button className="info-inline-button" type="button" onClick={() => { setOrderNo("P100129"); setAccessToken("gst_demo_p100129"); setError(""); }}>Fill demo details →</button></div></div>
      <h2>Already signed in?</h2>
      <p>You can also find orders in your <Link href="/account">account area</Link>. Guest orders need the access token from their confirmation link; an order number alone does not open the order details.</p>
    </InfoPage>
  );
}
