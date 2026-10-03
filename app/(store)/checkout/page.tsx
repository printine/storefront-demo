"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PRODUCTS, money } from "@/lib/catalog";
import { placeOrder, useStore } from "@/lib/store";
import { listAddresses } from "@/lib/customer-addresses";
import { countryName, normalizeCountryCode } from "@/lib/countries";
import { getShippingQuotes, listShippingDestinations, validateShippingSelection, type CheckoutShippingOption } from "@/lib/shipping-client";
import type { Address } from "@/lib/types";

export default function CheckoutPage() {
  const router = useRouter();
  const { cart, auth, authReady } = useStore();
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
  const [savedAddresses, setSavedAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [checkoutError, setCheckoutError] = useState("");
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

  const lines = cart.map((item) => {
    const product = PRODUCTS.find((p) => p.id === item.productId);
    const variant = product?.variants.find((v) => v.id === item.variantId);
    return { item, product, variant };
  });
  const subtotal = lines.reduce((n, l) => n + (l.variant?.price ?? 0) * l.item.quantity, 0);
  const shippingCart = cart.map((item) => ({ productId: item.productId, variantId: item.variantId, quantity: item.quantity }));
  const shippingCartKey = JSON.stringify(shippingCart);
  const destination = { countryCode: addr.country, state: addr.state, postal: addr.postal };
  const requestKey = JSON.stringify([shippingCartKey, addr.country, addr.state, addr.postal, quoteRefresh]);
  const destinationAvailable = countries.some((country) => country.code === addr.country);
  const currentOptions = quotedRequestKey === requestKey ? shippingOptions : [];
  const shippingLoading = Boolean(addr.country && destinationAvailable && cart.length && quotedRequestKey !== requestKey);
  const selectedOption = currentOptions.find((option) => option.quoteId === selectedQuoteId);
  const displayedSubtotal = quotedRequestKey === requestKey && quotedSubtotalCents !== null ? quotedSubtotalCents / 100 : subtotal;
  const shipping = selectedOption ? selectedOption.priceCents / 100 : null;
  const total = shipping === null ? null : displayedSubtotal + shipping;

  useEffect(() => { latestRequestKey.current = requestKey; }, [requestKey]);

  useEffect(() => {
    if (!addr.country || destinationsLoading || !shippingCartKey || !cart.length) return;
    if (!countries.some((country) => country.code === addr.country)) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getShippingQuotes(JSON.parse(shippingCartKey), { countryCode: addr.country, state: addr.state, postal: addr.postal }, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          setShippingOptions(result.options); setQuotedSubtotalCents(result.subtotalCents);
          setSelectedQuoteId(result.options[0]?.quoteId ?? "");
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
  }, [addr.country, addr.state, addr.postal, countries, destinationsLoading, shippingCartKey, cart.length, requestKey]);

  async function pay() {
    if (!cart.length || !selectedOption || placing) return;
    if (!email.trim() || !email.includes("@") || !addr.firstName.trim() || !addr.lastName.trim() || !addr.address1.trim() || !addr.city.trim() || !addr.postal.trim() || !addr.country.trim()) {
      setCheckoutError("Enter a valid email and complete the required shipping address fields.");
      return;
    }
    setCheckoutError(""); setPlacing(true);
    try {
      const checked = await validateShippingSelection(selectedOption.quoteId, shippingCart, destination);
      if (latestRequestKey.current !== requestKey) throw new Error("Your cart or address changed. Review the updated delivery options.");
      const key = idem || `idem_${crypto.randomUUID()}`;
      setIdem(key);
      const orderNo = `P${100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000)}`;
      const accessToken = `gst_${crypto.randomUUID()}`;
      placeOrder({
      orderNo,
      accessToken,
      email,
      date: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      items: lines.map((l) => ({
        title: l.product?.title ?? "Item",
        variant: l.variant?.title ?? "",
        quantity: l.item.quantity,
        unitPrice: l.variant?.price ?? 0,
        previewLabel: l.item.previewUrl || "Preview",
        snapshot: l.item.snapshot,
      })),
      subtotal: checked.subtotalCents / 100,
      shipping: checked.shippingCents / 100,
      total: checked.totalCents / 100,
      shippingMethod: checked.name,
      address: { ...addr, country: countryName(addr.country), phone: phone || addr.phone },
      status: "Order confirmed",
      timeline: [
        { title: "Demo order created", detail: "Checkout completed without a payment." },
        { title: "Production queued", detail: "This is a simulated Printine fulfillment event." },
        { title: "Production", detail: "A live store would update this status as work progresses." },
        { title: "Shipping", detail: "A live store would add tracking after shipment." },
      ],
      });
      router.push(`/orders/${orderNo}?access_token=${accessToken}`);
    } catch (cause) {
      setCheckoutError(cause instanceof Error ? cause.message : "Shipping changed. Review the available options.");
      setQuoteRefresh((current) => current + 1);
    } finally { setPlacing(false); }
  }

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
          <h3>Shipping address</h3>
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
          <h3>Shipping</h3>
          {destinationsError ? <p className="err" role="alert">{destinationsError}</p> : null}
          {!addr.country ? <p className="muted">Choose a delivery country to see available methods.</p> : null}
          {shippingLoading ? <p className="muted">Calculating delivery options…</p> : null}
          {!destinationsLoading && addr.country && !destinationAvailable ? <p className="err" role="alert">This country is not currently available for delivery.</p> : null}
          {!shippingLoading && quotedRequestKey === requestKey && shippingError ? <p className="err" role="alert">{shippingError}</p> : null}
          {!shippingLoading && currentOptions.map((option) => <label className="checkout-shipping-option" key={option.quoteId}>
            <input type="radio" name="ship" checked={selectedQuoteId === option.quoteId} onChange={() => setSelectedQuoteId(option.quoteId)} />
            <span><strong>{option.name}</strong><small>{option.minDays}–{option.maxDays} business days in transit after production</small></span>
            <b>{option.priceCents === 0 ? "Free" : money(option.priceCents / 100)}</b>
          </label>)}
          <h3>Payment</h3>
          <div style={{ border: "1px solid #ccc", padding: 14 }}>
            <div className="field">
              <label htmlFor="card">Card number (demo)</label>
              <input id="card" className="input" defaultValue="4242 4242 4242 4242" />
            </div>
            <p className="muted">Demo checkout does not charge your card. The server verifies the delivery quote before creating a browser-local demo order.</p>
          </div>
        </div>
        <aside className="summary">
          <h2>Your order</h2>
          {lines.map((l) => (
            <div className="row" key={l.item.id}>
              <span>{l.product?.title} × {l.item.quantity}</span>
              <b>{money((l.variant?.price ?? 0) * l.item.quantity)}</b>
            </div>
          ))}
          <div className="row"><span>Shipping{selectedOption ? ` · ${selectedOption.name}` : ""}</span><b>{shipping === null ? "At checkout" : money(shipping)}</b></div>
          <hr />
          <div className="row"><b>Total</b><b>{total === null ? "—" : money(total)}</b></div>
          {checkoutError ? <p className="err" role="alert">{checkoutError}</p> : null}
          <button className="btn dark" style={{ width: "100%" }} type="button" onClick={pay} disabled={!selectedOption || shippingLoading || placing}>
            {placing ? "Checking delivery…" : "Pay & place order"}
          </button>
        </aside>
      </div>
    </div>
  );
}
