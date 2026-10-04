"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AddressBook } from "@/components/AddressBook";
import { money } from "@/lib/catalog";
import { listAddresses } from "@/lib/customer-addresses";
import { changeCustomerPassword, register, retryCartSync, saveProfile, signIn, signOut, useStore } from "@/lib/store";
import type { CustomerProfile, StoreOrder } from "@/lib/types";

type Tab = "overview" | "orders" | "addresses" | "profile";
const sections: { id: Tab; label: string; description: string }[] = [
  { id: "overview", label: "Overview", description: "Your account at a glance" },
  { id: "orders", label: "Orders", description: "Saved checkout history" },
  { id: "addresses", label: "Addresses", description: "Shipping details for checkout" },
  { id: "profile", label: "Account settings", description: "Profile and password" },
];

export default function AccountPage() {
  const { auth, authReady, cartSyncError } = useStore();
  const [tab, setTab] = useState<Tab>("overview");
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [addressCount, setAddressCount] = useState<number | null>(null);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState("");

  useEffect(() => {
    if (!auth) return;
    let active = true;
    fetch("/api/store/account/orders", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Your orders could not be loaded.");
        return response.json() as Promise<{ orders: StoreOrder[] }>;
      })
      .then((result) => { if (active) { setOrders(result.orders); setOrdersError(""); setOrdersLoading(false); } })
      .catch(() => { if (active) { setOrdersError("Your orders could not be loaded. Reload the page to try again."); setOrdersLoading(false); } });
    return () => { active = false; };
  }, [auth]);

  useEffect(() => {
    if (!auth || tab !== "overview") return;
    let active = true;
    listAddresses()
      .then((saved) => { if (active) setAddressCount(saved.length); })
      .catch(() => { if (active) setAddressCount(null); });
    return () => { active = false; };
  }, [auth, tab]);

  async function submitAuth(event: React.FormEvent) {
    event.preventDefault();
    setPending(true); setError("");
    try {
      if (mode === "signin") await signIn(email, password);
      else await register({ firstName, lastName, email, phone: "" }, password);
      setPassword(""); setNotice(""); setTab("overview");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to continue."); }
    finally { setPending(false); }
  }

  async function logout() {
    setPending(true); setError("");
    try { await signOut(); setOrders([]); setOrdersLoading(true); setOrdersError(""); setTab("overview"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to sign out."); }
    finally { setPending(false); }
  }

  if (!authReady) return <div className="w account-loading">Loading account…</div>;

  if (!auth) return <div className="w account-auth-page">
    <div className="account-auth-copy">
      <div className="ey">CANVAS &amp; CO. ACCOUNT</div>
      <h1>{mode === "signin" ? "Welcome back." : "Make it yours."}</h1>
      <p>{mode === "signin" ? "Sign in to bring your bag, saved addresses, and orders together." : "Create an account to keep your bag and shipping details ready on every device."}</p>
      <div className="account-auth-note"><span>✳</span><div><strong>Made for a smoother checkout</strong><small>Your saved addresses are available whenever you sign in.</small></div></div>
    </div>
    <div className="account-auth-card">
      <div className="ey">{mode === "signin" ? "SIGN IN" : "CREATE ACCOUNT"}</div>
      <h2>{mode === "signin" ? "Your account" : "Join Canvas & Co."}</h2>
      {notice ? <p className="account-success" role="status">{notice}</p> : null}
      <form onSubmit={submitAuth}>
        {mode === "register" ? <div className="two">
          <div className="field"><label htmlFor="register-first">First name</label><input id="register-first" className="input" autoComplete="given-name" value={firstName} onChange={(event) => setFirstName(event.target.value)} required /></div>
          <div className="field"><label htmlFor="register-last">Last name</label><input id="register-last" className="input" autoComplete="family-name" value={lastName} onChange={(event) => setLastName(event.target.value)} required /></div>
        </div> : null}
        <div className="field"><label htmlFor="account-email">Email</label><input id="account-email" className="input" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></div>
        <div className="field"><label htmlFor="account-password">Password</label><input id="account-password" className="input" type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={mode === "register" ? 12 : undefined} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required /></div>
        {mode === "register" ? <p className="account-hint">Use at least 12 characters.</p> : null}
        {error ? <p className="err" role="alert">{error}</p> : null}
        <button className="btn dark account-submit" type="submit" disabled={pending}>{pending ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</button>
      </form>
      {mode === "signin" ? <Link className="account-minor-link" href="/forgot-password">Forgot your password?</Link> : null}
      <div className="account-auth-switch">{mode === "signin" ? "New here?" : "Already have an account?"} <button type="button" onClick={() => { setMode(mode === "signin" ? "register" : "signin"); setError(""); setNotice(""); setPassword(""); }}>{mode === "signin" ? "Create an account" : "Sign in"}</button></div>
    </div>
  </div>;

  return <div className="w account-page">
    <header className="account-header">
      <div><div className="ey">MY ACCOUNT</div><h1>Welcome back, {auth.firstName}.</h1><p>{auth.email}</p></div>
      <span className="account-avatar" aria-hidden="true">{auth.firstName.slice(0, 1).toUpperCase()}</span>
    </header>
    <div className="account-layout">
      <aside className="account-sidebar">
        <div className="account-sidebar-label">ACCOUNT MENU</div>
        <nav aria-label="Account sections">{sections.map((section) => <button key={section.id} type="button" className={`account-nav-item ${tab === section.id ? "active" : ""}`} aria-current={tab === section.id ? "page" : undefined} onClick={() => { setTab(section.id); setError(""); }}><span>{section.label}</span><span aria-hidden="true">↗</span></button>)}</nav>
        <button className="account-signout" type="button" onClick={logout} disabled={pending}>Sign out <span aria-hidden="true">↗</span></button>
      </aside>
      <div className="account-content">
        {cartSyncError ? <p className="err" role="alert">Your bag could not sync: {cartSyncError} <button type="button" onClick={() => void retryCartSync().catch(() => {})}>Try again</button></p> : null}
        {error ? <p className="err" role="alert">{error}</p> : null}
        {tab === "overview" ? <AccountOverview profile={auth} orders={orders} ordersLoading={ordersLoading} ordersError={ordersError} addressCount={addressCount} onNavigate={setTab} /> : null}
        {tab === "orders" ? <OrdersPanel orders={orders} loading={ordersLoading} error={ordersError} onClaimed={(order) => { setOrders((current) => [order, ...current.filter((entry) => entry.orderNo !== order.orderNo)]); setOrdersError(""); }} /> : null}
        {tab === "addresses" ? <AddressBook profile={auth} /> : null}
        {tab === "profile" ? <AccountSettings key={auth.email} profile={auth} onPasswordChanged={() => { setNotice("Password updated. Sign in again with your new password."); setMode("signin"); setTab("overview"); setEmail(auth.email); setPassword(""); }} /> : null}
      </div>
    </div>
  </div>;
}

function AccountOverview({ profile, orders, ordersLoading, ordersError, addressCount, onNavigate }: { profile: CustomerProfile; orders: StoreOrder[]; ordersLoading: boolean; ordersError: string; addressCount: number | null; onNavigate: (tab: Tab) => void }) {
  return <section className="account-overview">
    <div className="account-section-heading"><div className="ey">AT A GLANCE</div><h2>Your space, all in one place.</h2><p>Keep your details ready and find what you need quickly.</p></div>
    <div className="account-overview-grid">
      <button type="button" onClick={() => onNavigate("orders")} className="account-feature-card"><span>01 / ORDERS</span><strong>{ordersError ? "Orders unavailable" : ordersLoading ? "Loading orders…" : `${orders.length} saved ${orders.length === 1 ? "order" : "orders"}`}</strong><small>Your checkout history</small><b aria-hidden="true">↗</b></button>
      <button type="button" onClick={() => onNavigate("addresses")} className="account-feature-card"><span>02 / ADDRESSES</span><strong>{addressCount === null ? "Saved addresses" : `${addressCount} saved ${addressCount === 1 ? "address" : "addresses"}`}</strong><small>Manage your shipping details</small><b aria-hidden="true">↗</b></button>
      <button type="button" onClick={() => onNavigate("profile")} className="account-feature-card"><span>03 / ACCOUNT</span><strong>Profile &amp; security</strong><small>Update your details or password</small><b aria-hidden="true">↗</b></button>
    </div>
    <div className="account-overview-bottom"><div><div className="ey">PROFILE</div><h3>{profile.firstName} {profile.lastName}</h3><p>{profile.email}</p></div><button className="account-text-link" type="button" onClick={() => onNavigate("profile")}>Edit profile <span aria-hidden="true">↗</span></button></div>
  </section>;
}

function OrdersPanel({ orders, loading, error, onClaimed }: { orders: StoreOrder[]; loading: boolean; error: string; onClaimed: (order: StoreOrder) => void }) {
  const [orderNo, setOrderNo] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [claimError, setClaimError] = useState("");
  const [claiming, setClaiming] = useState(false);
  async function claim(event: React.FormEvent) {
    event.preventDefault(); setClaiming(true); setClaimError("");
    try {
      const response = await fetch("/api/store/account/orders", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "x-printine-request": "1" }, body: JSON.stringify({ orderNo, accessToken }) });
      const result = await response.json() as { order?: StoreOrder; error?: string };
      if (!response.ok || !result.order) throw new Error(result.error || "Could not save this order.");
      onClaimed(result.order); setOrderNo(""); setAccessToken("");
    } catch (cause) { setClaimError(cause instanceof Error ? cause.message : "Could not save this order."); }
    finally { setClaiming(false); }
  }
  return <section>
    <div className="account-section-heading"><div className="ey">YOUR ORDERS</div><h2>Order history</h2><p>Orders placed while signed in are saved to your account. This checkout is a demo; no payment is taken.</p></div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {loading ? <p>Loading orders…</p> : orders.length ? <div className="account-order-list">{orders.map((order) => <article className="account-order" key={order.orderNo}><div><span className="ey">{order.date}</span><h3>Order #{order.orderNo}</h3><p>{order.items.map((item) => `${item.title} × ${item.quantity}`).join(", ")}</p></div><div className="account-order-side"><span className="status">{order.status}</span><strong>{money(order.total)}</strong><Link href={`/orders/${order.orderNo}`}>View order ↗</Link></div></article>)}</div> : !error ? <div className="account-empty"><span aria-hidden="true">✳</span><h3>No saved orders yet</h3><p>Find something you love and try the sample checkout.</p><Link className="btn dark" href="/shop">Explore the collection</Link></div> : null}
    <form className="account-settings-card" onSubmit={claim} style={{ marginTop: 24 }}>
      <h3>Save a guest order</h3><p className="muted">Have an earlier guest checkout? Use its order number and access token from the confirmation link to add it to this account.</p>
      <div className="two"><div className="field"><label htmlFor="claim-order-number">Order number</label><input id="claim-order-number" className="input" value={orderNo} onChange={(event) => setOrderNo(event.target.value)} required /></div><div className="field"><label htmlFor="claim-order-token">Access token</label><input id="claim-order-token" className="input" value={accessToken} onChange={(event) => setAccessToken(event.target.value)} required /></div></div>
      {claimError ? <p className="err" role="alert">{claimError}</p> : null}<button className="btn dark" type="submit" disabled={claiming}>{claiming ? "Saving…" : "Save to account"}</button>
    </form>
  </section>;
}

function AccountSettings({ profile, onPasswordChanged }: { profile: CustomerProfile; onPasswordChanged: () => void }) {
  return <section>
    <div className="account-section-heading"><div className="ey">ACCOUNT SETTINGS</div><h2>Your details &amp; security</h2><p>Keep your contact information current and your account secure.</p></div>
    <div className="account-settings-stack"><ProfileForm auth={profile} /><PasswordForm onPasswordChanged={onPasswordChanged} /></div>
  </section>;
}

function ProfileForm({ auth }: { auth: CustomerProfile }) {
  const [profile, setProfile] = useState(auth);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setPending(true); setError(""); setSaved(false);
    try { await saveProfile(profile); setSaved(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save profile."); }
    finally { setPending(false); }
  }
  return <form className="account-settings-card" onSubmit={submit}>
    <div className="account-settings-card-head"><div><span className="ey">PERSONAL INFORMATION</span><h3>Profile details</h3></div><span aria-hidden="true">01</span></div>
    <div className="two"><div className="field"><label htmlFor="profile-first">First name</label><input id="profile-first" className="input" autoComplete="given-name" value={profile.firstName} onChange={(event) => setProfile({ ...profile, firstName: event.target.value })} required maxLength={120} /></div><div className="field"><label htmlFor="profile-last">Last name</label><input id="profile-last" className="input" autoComplete="family-name" value={profile.lastName} onChange={(event) => setProfile({ ...profile, lastName: event.target.value })} required maxLength={120} /></div></div>
    <div className="two"><div className="field"><label htmlFor="profile-email">Email address</label><input id="profile-email" className="input" type="email" autoComplete="email" value={profile.email} onChange={(event) => setProfile({ ...profile, email: event.target.value })} required /></div><div className="field"><label htmlFor="profile-phone">Phone number</label><input id="profile-phone" className="input" type="tel" autoComplete="tel" value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} maxLength={50} /></div></div>
    {error ? <p className="err" role="alert">{error}</p> : null}{saved ? <p className="account-success" role="status">Profile saved.</p> : null}
    <button className="btn dark" type="submit" disabled={pending}>{pending ? "Saving…" : "Save changes"}</button>
  </form>;
}

function PasswordForm({ onPasswordChanged }: { onPasswordChanged: () => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError("");
    if (newPassword !== confirmPassword) { setError("New passwords do not match."); return; }
    if (currentPassword === newPassword) { setError("Choose a new password that is different from your current password."); return; }
    setPending(true);
    try { await changeCustomerPassword(currentPassword, newPassword); onPasswordChanged(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to change password."); }
    finally { setPending(false); }
  }
  return <form className="account-settings-card" onSubmit={submit}>
    <div className="account-settings-card-head"><div><span className="ey">SECURITY</span><h3>Change password</h3></div><span aria-hidden="true">02</span></div>
    <p className="account-settings-help">Use 12–128 characters. After changing your password, all devices will be signed out.</p>
    <div className="field"><label htmlFor="current-password">Current password</label><input id="current-password" className="input" type={showPasswords ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></div>
    <div className="two"><div className="field"><label htmlFor="new-password">New password</label><input id="new-password" className="input" type={showPasswords ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></div><div className="field"><label htmlFor="confirm-password">Confirm new password</label><input id="confirm-password" className="input" type={showPasswords ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required /></div></div>
    <label className="account-show-password"><input type="checkbox" checked={showPasswords} onChange={(event) => setShowPasswords(event.target.checked)} /> Show passwords</label>
    {error ? <p className="err" role="alert">{error}</p> : null}
    <button className="btn dark" type="submit" disabled={pending}>{pending ? "Updating…" : "Update password"}</button>
  </form>;
}
