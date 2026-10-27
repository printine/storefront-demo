"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { money } from "@/lib/catalog";
import { clearCart, refreshAccountCart, useStore } from "@/lib/store";
import { cartLines, cartSubtotalCents } from "@/lib/cart-catalog";
import { usePurchasableProducts } from "@/lib/use-purchasable-products";
import { listAddresses } from "@/lib/customer-addresses";
import { normalizeCountryCode } from "@/lib/countries";
import { getShippingQuotes, listShippingDestinations, type CheckoutShippingOption } from "@/lib/shipping-client";
import type { Address } from "@/lib/types";
import { prepareCartOrderPreviews } from "@/lib/prepare-order-previews";
import { ProductPlaceholder } from "@/components/ProductArtwork";
import { STRIPE_PENDING_KEY } from "@/lib/checkout-payment";

export default function CheckoutPage() {
  const router = useRouter();
  const { cart, auth, authReady, cartSyncError } = useStore();
  const { products, loading: productsLoading, error: productsError } = usePurchasableProducts();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  const [destinationsLoading, setDestinationsLoading] = useState(true);
  const [shippingOptions, setShippingOptions] = useState<CheckoutShippingOption[]>([]);
  const [selectedQuoteId, setSelectedQuoteId] = useState("");
  const [quotedRequestKey, setQuotedRequestKey] = useState("");
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const latestRequestKey = useRef("");
  const [shippingError, setShippingError] = useState("");
  const [destinationsError, setDestinationsError] = useState("");
  const [quotedSubtotalCents, setQuotedSubtotalCents] = useState<number | null>(null);
  const [placing, setPlacing] = useState(false);
  const [idem, setIdem] = useState("");
  const [guestToken, setGuestToken] = useState("");
  const [savedAddresses, setSavedAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [checkoutError, setCheckoutError] = useState("");
  const [stripeEnabled, setStripeEnabled] = useState(false);
  const [paymentNotice, setPaymentNotice] = useState("");
  const [addr, setAddr] = useState<Address>({
    id: "checkout",
    firstName: "", lastName: "", phone: "", country: "", address1: "", address2: "", city: "", state: "", postal: "",
  });

  useEffect(() => {
    let active = true;
    listShippingDestinations().then((result) => { if (active) setCountries(result.countries); })
      .catch((cause) => { if (active) setDestinationsError(cause instanceof Error ? cause.message : "Delivery countries are unavailable."); })
      .finally(() => { if (active) setDestinationsLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/store/checkout/config", { cache: "no-store" }).then((response) => response.ok ? response.json() as Promise<{ stripe: boolean }> : null)
      .then((result) => { if (active && result) setStripeEnabled(result.stripe); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("payment") !== "cancelled") return;
    const orderNo = params.get("order") ?? "";
    let pending: { orderNo?: string; accessToken?: string } = {};
    try { pending = JSON.parse(sessionStorage.getItem(STRIPE_PENDING_KEY) ?? "{}") as typeof pending; } catch {}
    sessionStorage.removeItem(STRIPE_PENDING_KEY);
    window.history.replaceState(null, "", "/checkout");
    const cancelled = /^P[A-Z0-9]{8,24}$/.test(orderNo) ? fetch("/api/store/checkout/stripe/cancel", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "x-printine-request": "1" },
      body: JSON.stringify({ orderNo, ...(pending.orderNo === orderNo && pending.accessToken ? { accessToken: pending.accessToken } : {}) }) }) : Promise.resolve(null);
    void cancelled.catch(() => null).then(() => setPaymentNotice("Payment was cancelled. Your bag is still here whenever you’re ready."));
  }, []);

  useEffect(() => {
    if (!authReady || !auth) return;
    let active = true;
    listAddresses().then((saved) => {
      if (!active) return;
      setSavedAddresses(saved);
      setEmail(auth.email);
      const chosen = saved.find((address) => address.isDefault) ?? saved[0];
      setPhone(chosen?.phone || auth.phone);
      setAddr(chosen ? { ...chosen, country: normalizeCountryCode(chosen.country) ?? "" } : { id: "checkout", firstName: auth.firstName, lastName: auth.lastName, phone: auth.phone, country: "", address1: "", address2: "", city: "", state: "", postal: "" });
      setSelectedAddressId(chosen?.id ?? "");
    }).catch(() => {
      if (!active) return;
      setEmail(auth.email);
      setPhone(auth.phone);
      setAddr({ id: "checkout", firstName: auth.firstName, lastName: auth.lastName, phone: auth.phone, country: "", address1: "", address2: "", city: "", state: "", postal: "" });
      setCheckoutError("Saved addresses could not be loaded. You can enter a shipping address below.");
    });
    return () => { active = false; };
  }, [authReady, auth]);

  function changeAddress(patch: Partial<Address>) {
    setAddr((current) => ({ ...current, ...patch }));
    setSelectedAddressId("");
  }

  const lines = cartLines(cart, products);
  const unavailable = !productsLoading && lines.some(({ item, product, variant }) => !product || !variant ||
    (product.sourceKind === "model" && (item.personalizationMode !== "full_custom" || !item.designSessionId || !item.designReference || !item.previewUrl)) ||
    (product.sourceKind === "design_product" && (product.customizationMode === "easy_customize"
      ? item.personalizationMode !== "easy_customize" || !item.designSessionId || !item.designReference || !item.previewUrl
      : product.customizationMode !== "ready_to_buy" || item.personalizationMode !== undefined)));
  const subtotalCents = cartSubtotalCents(cart, products);
  const shippingCart = cart.map((item) => ({ productId: item.productId, variantId: item.variantId, quantity: item.quantity,
    ...(item.personalizationMode === "full_custom" || item.personalizationMode === "easy_customize" ? { personalizationMode: item.personalizationMode,
      designSessionId: item.designSessionId, designReference: item.designReference } : {}) }));
  const shippingCartKey = JSON.stringify(shippingCart);
  useEffect(() => { if (authReady && !cartSyncError) void prepareCartOrderPreviews(JSON.parse(shippingCartKey)).catch(() => {}); }, [authReady, cartSyncError, shippingCartKey]);
  const requestKey = JSON.stringify([shippingCartKey, addr.country, addr.state, addr.postal, quoteRefresh]);
  const destinationAvailable = countries.some((country) => country.code === addr.country);
  const currentOptions = quotedRequestKey === requestKey ? shippingOptions : [];
  const shippingLoading = Boolean(addr.country && destinationAvailable && cart.length && !productsLoading && !unavailable && quotedRequestKey !== requestKey);
  const selectedOption = currentOptions.find((option) => option.quoteId === selectedQuoteId);
  const displayedSubtotal = quotedRequestKey === requestKey && quotedSubtotalCents !== null ? quotedSubtotalCents / 100 : subtotalCents / 100;
  const priceMismatch = quotedRequestKey === requestKey && quotedSubtotalCents !== null && quotedSubtotalCents !== subtotalCents;
  const shipping = selectedOption ? selectedOption.priceCents / 100 : null;
  const total = shipping === null ? null : displayedSubtotal + shipping;

  useEffect(() => { latestRequestKey.current = requestKey; }, [requestKey]);

  useEffect(() => {
    if (!addr.country || destinationsLoading || productsLoading || unavailable || !shippingCartKey || !cart.length) return;
    if (!countries.some((country) => country.code === addr.country)) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getShippingQuotes(JSON.parse(shippingCartKey), { countryCode: addr.country, state: addr.state, postal: addr.postal }, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          setShippingOptions(result.options); setQuotedSubtotalCents(result.subtotalCents);
          setSelectedQuoteId("");
          setShippingError(result.options.length ? "" : "No delivery method is available for this address and cart.");
          setQuotedRequestKey(requestKey);
        })
        .catch((cause) => { if (!controller.signal.aborted) {
          setShippingOptions([]); setSelectedQuoteId(""); setQuotedSubtotalCents(null);
          setShippingError(cause instanceof Error ? cause.message : "Unable to calculate shipping.");
          setQuotedRequestKey(requestKey);
        } });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [addr.country, addr.state, addr.postal, countries, destinationsLoading, productsLoading, unavailable, shippingCartKey, cart.length, requestKey]);

  async function pay() {
    if (!authReady || cartSyncError || !cart.length || !selectedOption || placing || productsLoading || unavailable || priceMismatch) return;
    if (!email.trim() || !email.includes("@") || !addr.firstName.trim() || !addr.lastName.trim() || !addr.address1.trim() || !addr.city.trim() || !addr.postal.trim() || !addr.country.trim()) {
      setCheckoutError("Enter a valid email and complete the required shipping address fields.");
      return;
    }
    setCheckoutError(""); setPaymentNotice(""); setPlacing(true);
    let redirecting = false;
    try {
      if (latestRequestKey.current !== requestKey) throw new Error("Your cart or address changed. Review the updated delivery options.");
      const key = idem || `idem_${crypto.randomUUID()}`;
      setIdem(key);
      const accessToken = guestToken || `gst_${crypto.randomUUID()}`;
      setGuestToken(accessToken);
      const sendOrder = () => fetch("/api/store/orders", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "x-printine-request": "1" }, body: JSON.stringify({ cart: shippingCart, quoteId: selectedOption.quoteId, email, address: { ...addr, phone: phone || addr.phone }, idempotencyKey: key, accessToken }) });
      let response = await sendOrder();
      let result = await response.json() as { order?: { orderNo: string }; accessToken?: string; checkoutUrl?: string; error?: string; restart?: boolean; code?: string };
      if (!response.ok && result.code === "CHECKOUT_PREVIEW_REQUIRED") {
        await prepareCartOrderPreviews(shippingCart);
        if (latestRequestKey.current !== requestKey) throw new Error("Your cart or address changed. Review the updated delivery options.");
        response = await sendOrder(); result = await response.json();
      }
      if (result.restart) { setIdem(""); setGuestToken(""); }
      if (!response.ok || !result.order || !result.accessToken) throw new Error(result.error || "Order could not be saved.");
      if (result.checkoutUrl) {
        sessionStorage.setItem(STRIPE_PENDING_KEY, JSON.stringify({ orderNo: result.order.orderNo, accessToken: result.accessToken }));
        redirecting = true;
        window.location.assign(result.checkoutUrl);
        return;
      }
      if (auth) await refreshAccountCart().catch(() => {});
      else await clearCart();
      router.push(`/orders/${result.order.orderNo}?access_token=${result.accessToken}`);
    } catch (cause) {
      setCheckoutError(cause instanceof Error ? cause.message : "Shipping changed. Review the available options.");
      setQuoteRefresh((current) => current + 1);
    } finally { if (!redirecting) setPlacing(false); }
  }

  if (!authReady) return <div className="w shophead"><p className="muted">Loading your bag…</p></div>;

  if (!cart.length) {
    return (
      <div className="w shophead">
        <h1 className="title">Checkout</h1>
        <p className="muted">Your bag is empty. <Link href="/shop">Continue shopping</Link></p>
      </div>
    );
  }

  return (
    <div className="w">
      <div className="layout">
        <div>
          <div className="ey">{auth ? "Account checkout" : "Guest checkout"}</div>
          <h1 className="title" style={{ fontSize: 38 }}>Where should we send it?</h1>
          <p className="muted">
            {auth ? "Your saved default address is ready to use. You can still edit the address for this demo order." : <>No account required. Already have one? <Link href="/account"><u>Sign in</u></Link></>}
          </p>
          <h3>Contact</h3>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="phone">Phone</label>
            <input id="phone" className="input" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <h3 className="checkout-address-heading"><span className="checkout-delivery__step">1</span>Shipping address</h3>
          {auth && savedAddresses.length > 0 ? <div className="checkout-saved-addresses">
            <label htmlFor="saved-address"><b>Use a saved address</b></label>
            <select id="saved-address" className="input" value={selectedAddressId} onChange={(event) => {
              const chosen = savedAddresses.find((address) => address.id === event.target.value);
              setSelectedAddressId(chosen?.id ?? "");
              setAddr(chosen ? { ...chosen, country: normalizeCountryCode(chosen.country) ?? "" } : { id: "checkout", firstName: auth.firstName, lastName: auth.lastName, phone: auth.phone, country: "", address1: "", address2: "", city: "", state: "", postal: "" });
              if (chosen?.phone) setPhone(chosen.phone);
            }}>
              <option value="">Enter a new address</option>
              {savedAddresses.map((address) => <option key={address.id} value={address.id}>{address.address1}, {address.city}{address.isDefault ? " (default)" : ""}</option>)}
            </select>
            <small className="muted">Changes made below apply only to this demo order. Manage saved addresses in <Link href="/account"><u>your account</u></Link>.</small>
          </div> : null}
          <div className="two">
            <div className="field">
              <label>First name</label>
              <input className="input" autoComplete="given-name" value={addr.firstName} onChange={(e) => changeAddress({ firstName: e.target.value })} />
            </div>
            <div className="field">
              <label>Last name</label>
              <input className="input" autoComplete="family-name" value={addr.lastName} onChange={(e) => changeAddress({ lastName: e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label>Address</label>
            <input className="input" autoComplete="address-line1" value={addr.address1} onChange={(e) => changeAddress({ address1: e.target.value })} />
          </div>
          <div className="field">
            <label>Apartment, suite (optional)</label>
            <input className="input" autoComplete="address-line2" value={addr.address2 ?? ""} onChange={(e) => changeAddress({ address2: e.target.value })} />
          </div>
          <div className="two">
            <div className="field">
              <label>City</label>
              <input className="input" autoComplete="address-level2" value={addr.city} onChange={(e) => changeAddress({ city: e.target.value })} />
            </div>
            <div className="field">
              <label>State / province</label>
              <input className="input" autoComplete="address-level1" value={addr.state} onChange={(e) => changeAddress({ state: e.target.value })} />
            </div>
          </div>
          <div className="two">
            <div className="field">
              <label>Postal code</label>
              <input className="input" autoComplete="postal-code" value={addr.postal} onChange={(e) => changeAddress({ postal: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="checkout-country">Country / region</label>
              <select id="checkout-country" className="input" autoComplete="country" value={countries.some((country) => country.code === addr.country) ? addr.country : ""} disabled={destinationsLoading} onChange={(e) => changeAddress({ country: e.target.value, state: "" })}>
                <option value="">{destinationsLoading ? "Loading destinations…" : "Select a delivery country"}</option>
                {countries.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}
              </select>
            </div>
          </div>
          <section className="checkout-delivery" aria-labelledby="checkout-delivery-title">
            <div className="checkout-delivery__heading"><span className="checkout-delivery__step">2</span><div><h3 id="checkout-delivery-title">Delivery method</h3><p>Shipping is calculated from your destination and the items in your bag.</p></div></div>
            {destinationsError ? <div className="checkout-delivery__message checkout-delivery__message--error" role="alert">{destinationsError}</div> : null}
            {!addr.country && !destinationsError ? <div className="checkout-delivery__message"><span className="checkout-delivery__message-icon" aria-hidden="true">↗</span><div><strong>Enter your delivery country</strong><p>Choose a country above to see available shipping methods and the full order total.</p></div></div> : null}
            {shippingLoading ? <div className="checkout-delivery__message" role="status"><span className="checkout-delivery__spinner" aria-hidden="true" /><div><strong>Finding delivery options</strong><p>We’re checking the latest shipping price for this address.</p></div></div> : null}
            {!destinationsLoading && addr.country && !destinationAvailable ? <div className="checkout-delivery__message checkout-delivery__message--error" role="alert">This country is not currently available for delivery.</div> : null}
            {!shippingLoading && quotedRequestKey === requestKey && shippingError ? <div className="checkout-delivery__message checkout-delivery__message--error" role="alert"><span>{shippingError}</span><button type="button" onClick={() => setQuoteRefresh((current) => current + 1)}>Try again</button></div> : null}
            {!shippingLoading && currentOptions.length > 0 ? <><p className="checkout-delivery__choice-title">Choose a shipping option</p><div className="checkout-delivery__options">{currentOptions.map((option) => <label className="checkout-shipping-option" key={option.quoteId}>
              <input type="radio" name="ship" checked={selectedQuoteId === option.quoteId} onChange={() => setSelectedQuoteId(option.quoteId)} />
              <span><strong>{option.name}</strong><small>{option.minDays}–{option.maxDays} business days in transit after production</small></span>
              <b>{option.priceCents === 0 ? "Free" : money(option.priceCents / 100)}</b>
            </label>)}</div><p className="checkout-delivery__footnote">Transit time begins after the product is made. Production time is not included.</p></> : null}
          </section>
          {stripeEnabled ? <div className="checkout-demo-note"><strong>Test payment with Stripe</strong><p>You’ll pay on Stripe’s secure checkout page in test mode. Use card <code>4242 4242 4242 4242</code> with any future date and any CVC. No real money is charged, and customized products go to Printine Sandbox only after payment.</p></div> :
            <div className="checkout-demo-note"><strong>Demo checkout</strong><p>No payment details are needed. Placing this order saves a test order in the shop admin and submits customized products to Printine Sandbox. No payment is collected.</p></div>}
        </div>
        <aside className="summary">
          <h2>Your order</h2>
          {productsLoading ? <p className="muted">Loading products…</p> : null}
          {lines.map((line) => {
            const imageUrl = line.item.personalizationMode ? line.item.previewUrl : line.product?.imageUrl;
            return <div className="checkout-summary-line" key={line.item.id}>
              <div className="checkout-summary-line__image" aria-hidden="true">
                {imageUrl ? <img src={imageUrl} alt="" /> : <ProductPlaceholder title={line.product?.title ?? ""} />}
              </div>
              <div className="checkout-summary-line__details">
                <strong>{line.product?.title ?? "Product unavailable"}</strong>
                <span>{line.item.specificationTitle || line.variant?.title || "Remove from bag"} · Qty {line.item.quantity}</span>
                {line.item.personalizationMode === "full_custom" ? <small>Full Custom · Your design</small> : null}
                {line.item.personalizationMode === "easy_customize" ? <small>Easy Customize · Your design</small> : null}
              </div>
              <b>{line.variant ? money(line.variant.priceCents * line.item.quantity / 100) : "—"}</b>
            </div>;
          })}
          {productsError ? <p className="err" role="alert">{productsError}</p> : null}
          {cartSyncError ? <p className="err" role="alert">Your bag could not sync. <Link href="/cart"><u>Review your bag</u></Link>.</p> : null}
          {unavailable ? <p className="err" role="alert">Some items are no longer available. <Link href="/cart"><u>Update your bag</u></Link>.</p> : null}
          {priceMismatch ? <p className="err" role="alert">Product prices changed. Reload checkout to review them.</p> : null}
          <div className="row"><span>Shipping{selectedOption ? ` · ${selectedOption.name}` : ""}</span><b>{shipping === null ? "Choose a method" : money(shipping)}</b></div>
          <hr />
          <div className="row"><b>Total</b><b>{total === null ? "—" : money(total)}</b></div>
          {paymentNotice ? <p className="checkout-payment-notice" role="status">{paymentNotice}</p> : null}
          {checkoutError ? <p className="err" role="alert">{checkoutError}</p> : null}
          <button className="btn dark" style={{ width: "100%" }} type="button" onClick={pay} aria-busy={placing} disabled={!authReady || Boolean(cartSyncError) || !selectedOption || shippingLoading || placing || productsLoading || unavailable || priceMismatch || Boolean(productsError)}>
            {placing ? <><span className="add-to-bag-spinner" aria-hidden="true" />{stripeEnabled ? "Opening secure payment…" : "Saving order…"}</> : stripeEnabled ? "Continue to payment" : "Place demo order"}
          </button>
          {placing ? <p className="checkout-summary-hint" role="status">Saving your order and design files. Please keep this page open.</p> : null}
          {!selectedOption && !shippingLoading && !placing ? <p className="checkout-summary-hint">Select a delivery method to continue.</p> : null}
        </aside>
      </div>
    </div>
  );
}
