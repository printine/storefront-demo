"use client";

import Link from "next/link";
import styles from "./AccountAuth.module.css";
import { AccountAuthFrame } from "./AccountAuthFrame";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, MapPin, PackageOpen, UserRound } from "lucide-react";
import { AddressBook } from "@/components/AddressBook";
import { AccountMenuItems, useStoreNavigation } from "@/components/StoreMenus";
import { money } from "@/lib/catalog";
import { listAddresses } from "@/lib/customer-addresses";
import { changeCustomerPassword, register, retryCartSync, saveProfile, signIn, signOut, useStore } from "@/lib/store";
import {TurnstileChallenge,type TurnstileChallengeHandle} from "@/components/TurnstileChallenge";
import type { CustomerProfile, StoreOrder } from "@/lib/types";

type Tab = "overview" | "orders" | "addresses" | "profile";

const authErrors: Record<string, string> = {
  unavailable: "Google sign-in is not available right now. Use your email and password instead.",
  denied: "Google sign-in was cancelled.",
  state: "Your Google sign-in took too long or was opened in another browser. Please try again.",
  exchange: "Google sign-in could not be completed. Please try again.",
  email: "We couldn't use that Google account. Make sure its email address is verified, or sign in with your password.",
  disabled: "This account is unavailable. Contact us if you need help.",
};

export default function AccountPage() {
  const challenge=useRef<TurnstileChallengeHandle>(null),googleChallenge=useRef<TurnstileChallengeHandle>(null);
  const { auth, authReady, cartSyncError } = useStore();
  const navigation = useStoreNavigation();
  const router = useRouter();
  const params = useSearchParams();
  const requestedTab = params.get("section");
  const tab: Tab = requestedTab === "orders" || requestedTab === "addresses" || requestedTab === "profile" ? requestedTab : "overview";
  const setTab = (next: Tab) => router.replace(next === "overview" ? "/account" : `/account?section=${next}`, { scroll: false });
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
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const authError = authErrors[params.get("auth_error") ?? ""] ?? "";
  const googleNotice = params.get("google");

  useEffect(() => {
    if (auth || !authReady) return;
    let active = true;
    fetch("/api/store/account/providers", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ google: boolean }> : { google: false })
      .then((result) => { if (active) setGoogleEnabled(result.google); })
      .catch(() => {});
    return () => { active = false; };
  }, [auth, authReady]);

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
      if(!challenge.current)throw Error("Security verification is not ready. Try again.");
      const token=await challenge.current.getToken();
      if (mode === "signin") await signIn(email, password,token);
      else await register({ firstName, lastName, email, phone: "" }, password,token);
      setPassword(""); setNotice(""); setTab("overview");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to continue."); }
    finally { challenge.current?.reset();setPending(false); }
  }

  async function googleSignIn(){
    if(pending)return;setPending(true);setError('');
    try{if(!googleChallenge.current)throw Error('Security verification is not ready. Try again.');const turnstileToken=await googleChallenge.current.getToken();const response=await fetch('/api/store/account/google/start',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json','x-printine-request':'1'},body:JSON.stringify({returnTo:'/account',...(turnstileToken?{turnstileToken}:{})})});const result=await response.json() as {url?:string;error?:string};if(!response.ok||!result.url)throw Error(result.error||'Google sign-in is unavailable.');if(new URL(result.url).origin!=='https://accounts.google.com')throw Error('Google sign-in is unavailable.');window.location.assign(result.url);}catch(cause){setError(cause instanceof Error?cause.message:'Google sign-in is unavailable.');}finally{googleChallenge.current?.reset();setPending(false);}
  }

  async function logout() {
    setPending(true); setError("");
    try { await signOut(); setOrders([]); setOrdersLoading(true); setOrdersError(""); setTab("overview"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to sign out."); }
    finally { setPending(false); }
  }

  if (!authReady) return <div className="w account-loading">Loading account…</div>;

  if (!auth) return <AccountAuthFrame>
      <div className={styles.card}>
        <div className={styles.eyebrow}>CANVAS &amp; CO. ACCOUNT</div>
        <h1 id="account-auth-title">{mode === "signin" ? "Welcome back." : "Make it yours."}</h1>
        <p className={styles.intro}>{mode === "signin" ? "Your bag, saved addresses, and orders. Right where you left them." : "A place for your orders, saved addresses, and a smoother checkout."}</p>
        {notice ? <p className="account-success" role="status">{notice}</p> : null}
        {authError && !error ? <p className="err" role="alert">{authError}</p> : null}
        {googleEnabled ? <>
          <button type="button" className="account-google" style={{width:"100%"}} disabled={pending} onClick={()=>void googleSignIn()}><GoogleMark />Continue with Google</button>
          <TurnstileChallenge ref={googleChallenge} action="customer_google"/>
          <div className="account-divider"><span>or use your email</span></div>
        </> : null}
        <form onSubmit={submitAuth} aria-busy={pending}>
          {mode === "register" ? <div className="two">
            <div className="field"><label htmlFor="register-first">First name</label><input id="register-first" className="input" autoComplete="given-name" value={firstName} onChange={(event) => setFirstName(event.target.value)} required /></div>
            <div className="field"><label htmlFor="register-last">Last name</label><input id="register-last" className="input" autoComplete="family-name" value={lastName} onChange={(event) => setLastName(event.target.value)} required /></div>
          </div> : null}
          <div className="field"><label htmlFor="account-email">Email</label><input id="account-email" className="input" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></div>
          <div className="field"><div className={styles.passwordLabel}><label htmlFor="account-password">Password</label>{mode === "signin" ? <Link href="/forgot-password">Forgot password?</Link> : null}</div><input id="account-password" className="input" type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={mode === "register" ? 12 : undefined} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required /></div>
          {mode === "register" ? <p className="account-hint">Use at least 12 characters.</p> : null}
          <TurnstileChallenge ref={challenge} action={mode==="signin"?"customer_login":"customer_registration"}/>
          {error ? <p className="err" role="alert">{error}</p> : null}
          <button className={`btn dark account-submit ${styles.submit}`} type="submit" disabled={pending}>{pending ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}<ArrowUpRight size={18} aria-hidden="true" /></button>
        </form>
        <div className={`account-auth-switch ${styles.switch}`}>{mode === "signin" ? "New here?" : "Already have an account?"} <button type="button" onClick={() => { setMode(mode === "signin" ? "register" : "signin"); setError(""); setNotice(""); setPassword(""); }}>{mode === "signin" ? "Create an account" : "Sign in"}</button></div>
        <Link className={styles.backToShop} href="/shop">Keep exploring <ArrowUpRight size={14} aria-hidden="true" /></Link>
      </div>
  </AccountAuthFrame>;

  return <div className="w account-page">
    <header className="account-header">
      <div><div className="ey">MY ACCOUNT</div><h1>Welcome back, {auth.firstName}.</h1><p>{auth.email}</p></div>
      <Link className="account-shop-link" href="/shop">Continue shopping <ArrowRight size={17} aria-hidden="true" /></Link>
    </header>
    <div className="account-layout">
      <aside className="account-sidebar">
        <div className="account-sidebar-label">ACCOUNT MENU</div>
        <nav aria-label="Account sections"><AccountMenuItems items={navigation.account} activeHref={tab === "overview" ? "/account" : `/account?section=${tab}`} /></nav>
        <button className="account-signout" type="button" onClick={logout} disabled={pending}>Sign out <span aria-hidden="true">→</span></button>
      </aside>
      <div className="account-content">
        {cartSyncError ? <p className="err" role="alert">Your bag could not sync: {cartSyncError} <button type="button" onClick={() => void retryCartSync().catch(() => {})}>Try again</button></p> : null}
        {error ? <p className="err" role="alert">{error}</p> : null}
        {googleNotice === "linked" ? <p className="account-success" role="status">Your Google account is now linked. You can sign in with Google or your password.</p> : null}
        {googleNotice === "password_removed" ? <p className="account-success" role="status">Your Google account is now linked. For your security, the earlier password on this email was removed and other devices were signed out. Sign in with Google, or set a new password under Profile &amp; security.</p> : null}
        {tab === "overview" ? <AccountOverview profile={auth} orders={orders} ordersLoading={ordersLoading} ordersError={ordersError} addressCount={addressCount} onNavigate={setTab} /> : null}
        {tab === "orders" ? <OrdersPanel orders={orders} loading={ordersLoading} error={ordersError} /> : null}
        {tab === "addresses" ? <AddressBook profile={auth} /> : null}
        {tab === "profile" ? <AccountSettings key={auth.email} profile={auth} hasPassword={auth.hasPassword !== false} onPasswordChanged={() => { setNotice("Password updated. Sign in again with your new password."); setMode("signin"); setTab("overview"); setEmail(auth.email); setPassword(""); }} /> : null}
      </div>
    </div>
  </div>;
}

function AccountOverview({ profile, orders, ordersLoading, ordersError, addressCount, onNavigate }: { profile: CustomerProfile; orders: StoreOrder[]; ordersLoading: boolean; ordersError: string; addressCount: number | null; onNavigate: (tab: Tab) => void }) {
  return <section className="account-overview">
    <div className="account-section-heading"><div className="ey">THE LITTLE DETAILS</div><h2>Make yourself at home.</h2><p>Your orders, addresses, and account details, all together.</p></div>
    <div className="account-overview-grid">
      <button type="button" onClick={() => onNavigate("orders")} className="account-feature-card"><span className="account-feature-icon"><PackageOpen size={21} strokeWidth={1.5} aria-hidden="true" /></span><span>ORDERS</span><strong>{ordersError ? "Orders unavailable" : ordersLoading ? "Loading orders…" : `${orders.length} saved ${orders.length === 1 ? "order" : "orders"}`}</strong><small>Your checkout history</small><ArrowRight className="account-feature-arrow" size={18} aria-hidden="true" /></button>
      <button type="button" onClick={() => onNavigate("addresses")} className="account-feature-card"><span className="account-feature-icon"><MapPin size={21} strokeWidth={1.5} aria-hidden="true" /></span><span>ADDRESSES</span><strong>{addressCount === null ? "Saved addresses" : `${addressCount} saved ${addressCount === 1 ? "address" : "addresses"}`}</strong><small>Manage your shipping details</small><ArrowRight className="account-feature-arrow" size={18} aria-hidden="true" /></button>
      <button type="button" onClick={() => onNavigate("profile")} className="account-feature-card"><span className="account-feature-icon"><UserRound size={21} strokeWidth={1.5} aria-hidden="true" /></span><span>ACCOUNT</span><strong>Profile &amp; security</strong><small>Update your details or password</small><ArrowRight className="account-feature-arrow" size={18} aria-hidden="true" /></button>
    </div>
    <div className="account-overview-bottom"><div><div className="ey">PROFILE</div><h3>{profile.firstName} {profile.lastName}</h3><p>{profile.email}</p></div><button className="account-text-link" type="button" onClick={() => onNavigate("profile")}>Edit profile <span aria-hidden="true">↗</span></button></div>
  </section>;
}

function OrdersPanel({ orders, loading, error }: { orders: StoreOrder[]; loading: boolean; error: string }) {
  return <section>
    <div className="account-section-heading account-orders-heading">
      <div><div className="ey">YOUR ORDERS</div><h2>Order history</h2><p>Review the orders saved to your account and revisit their details anytime.</p></div>
      {!loading && !error && orders.length ? <span className="account-orders-count">{orders.length} {orders.length === 1 ? "order" : "orders"}</span> : null}
    </div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {loading ? <div className="account-orders-loading" role="status">Loading your orders…</div> : orders.length ? <div className="account-order-list">{orders.map((order) => <OrderHistoryCard key={order.orderNo} order={order} />)}</div> : !error ? <div className="account-empty"><PackageOpen size={36} strokeWidth={1.4} aria-hidden="true" /><h3>Your first order starts here.</h3><p>Browse the collection and discover something made for you.</p><Link className="btn dark" href="/shop">Explore products</Link></div> : null}
    <p className="account-orders-demo-note">Demo checkout · No payment is collected.</p>
  </section>;
}

function OrderHistoryCard({ order }: { order: StoreOrder }) {
  const itemCount = order.items.reduce((total, item) => total + item.quantity, 0);
  const visibleItems = order.items.slice(0, 3);
  const remaining = order.items.length - visibleItems.length;
  return <article className="account-order">
    <div className="account-order__head">
      <div><span className="ey">PLACED {order.date}</span><h3>Order #{order.orderNo}</h3></div>
      <span className="account-order__status"><span aria-hidden="true" />{order.status}</span>
    </div>
    <div className="account-order__body">
      <div className="account-order__previews" aria-hidden="true">{visibleItems.map((item, index) => <div className="account-order__preview" key={index}>
        {item.previewUrl ? <img src={item.previewUrl} alt="" loading="lazy" /> : <span>{item.title.trim().slice(0, 1).toUpperCase() || "✳"}</span>}
      </div>)}{remaining > 0 ? <span className="account-order__more">+{remaining}</span> : null}</div>
      <div className="account-order__products">
        {visibleItems.map((item, index) => <p key={index}><strong>{item.title}</strong><span>{item.variant && item.variant !== "Default" ? `${item.variant} · ` : ""}Qty {item.quantity}</span></p>)}
        {remaining > 0 ? <small>+ {remaining} more {remaining === 1 ? "product" : "products"}</small> : null}
      </div>
    </div>
    <div className="account-order__foot">
      <div><span>{itemCount} {itemCount === 1 ? "item" : "items"}{order.shippingMethod ? ` · ${order.shippingMethod}` : ""}</span><strong>{money(order.total)}</strong></div>
      <Link href={`/orders/${encodeURIComponent(order.orderNo)}`}>View order details <ArrowUpRight size={17} aria-hidden="true" /></Link>
    </div>
  </article>;
}

function AccountSettings({ profile, hasPassword, onPasswordChanged }: { profile: CustomerProfile; hasPassword: boolean; onPasswordChanged: () => void }) {
  return <section>
    <div className="account-section-heading"><div className="ey">ACCOUNT SETTINGS</div><h2>Your details &amp; security</h2><p>Keep your contact information current and your account secure.</p></div>
    <div className="account-settings-stack"><ProfileForm auth={profile} /><PasswordForm hasPassword={hasPassword} onPasswordChanged={onPasswordChanged} /></div>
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

function PasswordForm({ hasPassword, onPasswordChanged }: { hasPassword: boolean; onPasswordChanged: () => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError("");
    if (newPassword !== confirmPassword) { setError("New passwords do not match."); return; }
    if (hasPassword && currentPassword === newPassword) { setError("Choose a new password that is different from your current password."); return; }
    setPending(true);
    try { await changeCustomerPassword(hasPassword ? currentPassword : null, newPassword); onPasswordChanged(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to change password."); }
    finally { setPending(false); }
  }
  return <form className="account-settings-card" onSubmit={submit}>
    <div className="account-settings-card-head"><div><span className="ey">SECURITY</span><h3>{hasPassword ? "Change password" : "Set a password"}</h3></div><span aria-hidden="true">02</span></div>
    <p className="account-settings-help">{hasPassword ? "Use 12–128 characters. After changing your password, all devices will be signed out." : "You sign in with Google. Add a password (12–128 characters) to also sign in with your email. All devices will be signed out afterwards."}</p>
    {hasPassword ? <div className="field"><label htmlFor="current-password">Current password</label><input id="current-password" className="input" type={showPasswords ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></div> : null}
    <div className="two"><div className="field"><label htmlFor="new-password">New password</label><input id="new-password" className="input" type={showPasswords ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></div><div className="field"><label htmlFor="confirm-password">Confirm new password</label><input id="confirm-password" className="input" type={showPasswords ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required /></div></div>
    <label className="account-show-password"><input type="checkbox" checked={showPasswords} onChange={(event) => setShowPasswords(event.target.checked)} /> Show passwords</label>
    {error ? <p className="err" role="alert">{error}</p> : null}
    <button className="btn dark" type="submit" disabled={pending}>{pending ? "Updating…" : hasPassword ? "Update password" : "Set password"}</button>
  </form>;
}

function GoogleMark() {
  return <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>;
}
