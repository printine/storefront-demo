"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect, useMemo, useState } from "react";
import { adminRequest, clearSession, getSession, type SessionUser } from "@/lib/admin/auth-client";
import { ORDER_COUNTS_UPDATED } from "@/lib/admin/order-counts";
import { AdminReadOnlyContext, AdminWriteContext, DemoPrivateNotice } from "./AdminAccess";
import { SidebarWalletBalance } from "./SidebarWalletBalance";

const COLLAPSE_KEY = "printine-admin-sidebar-collapsed";

const NAV = [
  { href: "/admin/dashboard", label: "Dashboard", group: null, icon: HomeIcon },
  { href: "/admin/products", label: "Products", group: "Catalog", icon: BoxIcon },
  { href: "/admin/categories", label: "Categories", group: "Catalog", icon: LayersIcon },
  { href: "/admin/collections", label: "Collections", group: "Catalog", icon: DiamondIcon },
  { href: "/admin/orders", label: "Orders", group: "Sales", icon: ListIcon },
  { href: "/admin/customers", label: "Customers", group: "Sales", icon: UserIcon },
  { href: "/admin/pages", label: "Pages", group: "Content", icon: FilesIcon },
  { href: "/admin/menus", label: "Menus", group: "Content", icon: ListIcon },
  { href: "/admin/files", label: "Files", group: "Content", icon: FilesIcon },
  { href: "/admin/users", label: "Users", group: "System", icon: UsersIcon },
  { href: "/admin/settings", label: "Settings", group: "System", icon: GearIcon },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<SessionUser | null>(null);
  const [authError, setAuthError] = useState("");
  const [unfulfilledCount, setUnfulfilledCount] = useState<number | null>(null);
  const readOnly = session?.readOnly === true;
  const privateSection = /^\/admin\/(files|users)(\/|$)/.test(pathname) || pathname === "/admin/products/import";
  const readOnlyEditor = /^\/admin\/(products\/[^/]+|categories\/[^/]+|collections\/[^/]+|pages\/[^/]+|menus\/[^/]+|orders\/[^/]+|settings\/.+|profile)$/.test(pathname);

  useEffect(() => {
    let active = true;
    getSession().then((user) => {
      if (!active) return;
      if (!user) {
        router.replace("/admin/login");
        return;
      }
      setSession(user);
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
      setReady(true);
    }).catch((error) => {
      if (active) setAuthError(error instanceof Error ? error.message : "Unable to load your session.");
    });
    return () => { active = false; };
  }, [router]);

  useEffect(() => {
    if (!ready) return;
    let active = true, revision = 0;
    const refresh = async () => {
      const requestRevision = ++revision;
      try {
        const result = await adminRequest<{ unfulfilled: number }>("/orders/summary");
        if (active && requestRevision === revision && Number.isSafeInteger(result.unfulfilled) && result.unfulfilled >= 0) setUnfulfilledCount(result.unfulfilled);
      } catch { /* Keep the last known count if a background refresh is unavailable. */ }
    };
    const refreshVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    void refresh();
    const timer = window.setInterval(refreshVisible, 30000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener(ORDER_COUNTS_UPDATED, refreshVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener(ORDER_COUNTS_UPDATED, refreshVisible);
    };
  }, [ready]);

  useEffect(() => {
    if (!mobileOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileOpen]);

  const crumb = useMemo(() => {
    if (pathname === "/admin/wallet") return "Printine Wallet";
    const item = NAV.find((n) => pathname === n.href || pathname.startsWith(`${n.href}/`));
    return item?.label ?? "Admin";
  }, [pathname]);

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
  }

  if (authError) {
    return <div className="login"><div className="loginbox"><h2>Unable to load admin</h2><p className="muted">{authError}</p><button className="btn" onClick={() => window.location.reload()}>Try again</button></div></div>;
  }

  if (!ready) {
    return <div className="login" />;
  }

  return (
    <AdminReadOnlyContext.Provider value={readOnly}><AdminWriteContext.Provider value={session?.role === "owner" || session?.role === "admin"}><div className={`app-shell ${collapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""} ${readOnly ? "is-read-only-demo" : ""}`}>
      {mobileOpen ? <button className="backdrop" aria-label="Close navigation" onClick={() => setMobileOpen(false)} /> : null}
      <aside className="side" id="admin-sidebar">
        <div className="side-brand">
          <Link href="/admin/dashboard" className="brand-link" aria-label="Canvas and Co. admin home" onClick={() => setMobileOpen(false)}>
            <span className="brand-mark">C</span>
            <span className="brand-wordmark">Canvas <span className="brand-amp">&amp;</span> Co.<span className="brand-caption">STORE ADMIN</span></span>
          </Link>
          <button className="side-mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}>×</button>
        </div>
        <nav aria-label="Admin navigation">
          {NAV.filter((item) => item.href !== "/admin/users" || session?.role === "owner").map((item, index, items) => (
            <div key={item.href}>
              {item.group && items[index - 1]?.group !== item.group ? (
                <b className="nav-label">{item.group}</b>
              ) : null}
              <Link
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`nav-btn ${pathname === item.href || pathname.startsWith(`${item.href}/`) ? "active" : ""}`}
                title={item.href === "/admin/orders" && unfulfilledCount !== null ? `Orders · ${unfulfilledCount} unfulfilled` : collapsed ? item.label : undefined}
                aria-label={item.href === "/admin/orders" && unfulfilledCount !== null ? `Orders, ${unfulfilledCount} unfulfilled orders` : item.label}
                aria-current={pathname === item.href || pathname.startsWith(`${item.href}/`) ? "page" : undefined}
              >
                <item.icon />
                <span className="nav-text">{item.label}</span>
                {item.href === "/admin/orders" && unfulfilledCount !== null ? <span className="nav-count" aria-hidden="true">{unfulfilledCount}</span> : null}
              </Link>
            </div>
          ))}
        </nav>
        <div className="side-bottom">
          <Link href="/admin/wallet" className={`nav-btn side-wallet ${pathname === "/admin/wallet" ? "active" : ""}`} aria-label="Printine Wallet" aria-describedby={!readOnly && (session?.role === "owner" || session?.role === "admin") ? "printine-sidebar-wallet-balance" : undefined} aria-current={pathname === "/admin/wallet" ? "page" : undefined} title="Printine Wallet" onClick={() => setMobileOpen(false)}><WalletIcon /><span className="nav-text" style={{ minWidth: 0, flex: 1 }}>Printine Wallet<SidebarWalletBalance session={session} /></span></Link>
          <button className="side-signout" onClick={async () => { try { await clearSession(); router.replace("/admin/login"); } catch (error) { setAuthError(error instanceof Error ? error.message : "Unable to sign out."); } }}><SignOutIcon /><span className="nav-text">Sign out</span></button>
        </div>
      </aside>
      <button
        className="sidebar-toggle"
        type="button"
        onClick={toggleCollapsed}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-controls="admin-sidebar"
        aria-expanded={!collapsed}
        title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m14.5 5-7 7 7 7" /></svg>
      </button>
      <main>
        <header className="top">
          <div className="top-location">
            <button className="btn mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}>☰</button>
            <span className="top-parent">Store admin</span><span className="top-separator">/</span><strong>{crumb}</strong>
          </div>
          <div className="top-actions">
            <span className="environment-pill"><span /> {readOnly ? "Read-only demo" : "Demo mode"}</span>
            <Link href="/" className="top-store-link">View storefront <span aria-hidden="true">↗</span></Link>
            <Link href="/admin/profile" className="avatar" aria-label="Profile">
              {session?.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase() || "AC"}
            </Link>
          </div>
        </header>
        <div className="content">
          {readOnly ? <div className="admin-demo-banner" role="note"><strong>Explore the admin, read-only.</strong><span>You’re viewing the current store. Personal details and credentials are hidden. Changes, uploads, payments and synchronization are disabled.</span></div> : null}
          {readOnly && privateSection ? <DemoPrivateNotice title={pathname.startsWith("/admin/products/import") ? "Product imports are disabled" : "Private merchant data"} /> : readOnly && readOnlyEditor ? <fieldset className="admin-demo-fieldset" disabled>{children}</fieldset> : children}
        </div>
      </main>
    </div></AdminWriteContext.Provider></AdminReadOnlyContext.Provider>
  );
}

function WalletIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M20 8V5a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h15V8H5a2 2 0 0 1 0-4M20 12h-5v4h5" /></svg>;
}

function FilesIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 14h8M8 17h5" /></svg>;
}
function SignOutIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M14 7l5 5-5 5M19 12H8" /></svg>;
}

function HomeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 10.5 12 4l8 6.5V20H4z" />
    </svg>
  );
}
function BoxIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 8h16v12H4zM4 8l8-4 8 4M12 4v16" />
    </svg>
  );
}
function LayersIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="m4 8 8-4 8 4-8 4-8-4Zm0 6 8 4 8-4" />
    </svg>
  );
}
function DiamondIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 3 21 12 12 21 3 12z" />
    </svg>
  );
}
function ListIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
    </svg>
  );
}
function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 19c1.5-3 4-4.5 7-4.5S17.5 16 19 19" />
    </svg>
  );
}
function UsersIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="9" cy="8" r="3" />
      <path d="M3 19c1.2-2.6 3.3-4 6-4s4.8 1.4 6 4" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M21 19c-.8-2-2.3-3.2-4.2-3.6" />
    </svg>
  );
}
function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.7.9 1.2 1.6 1.4H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </svg>
  );
}
