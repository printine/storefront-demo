"use client";
import Link from "next/link";
import { createContext, useContext } from "react";
import type { ResolvedMenuItem, StoreNavigation } from "@/lib/menus";

export const StoreNavigationContext = createContext<StoreNavigation>({ main: [], footer: [], account: [] });
export const useStoreNavigation = () => useContext(StoreNavigationContext);

export function StoreMenuItems({ items, mode, onNavigate }: { items: ResolvedMenuItem[]; mode: "desktop" | "mobile"; onNavigate?: () => void }) {
  const navigate = (event: React.MouseEvent<HTMLAnchorElement>) => {
    event.currentTarget.closest("nav")?.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((branch) => { branch.open = false; });
    onNavigate?.();
  };
  return <>{items.map((item) => item.children.length ? <details className={`store-menu-branch store-menu-branch--${mode}`} key={item.id}>
    <summary>{item.label}<span aria-hidden="true">⌄</span></summary>
    <div className="store-menu-submenu">{item.href !== "#" ? <Link className="store-menu-view-all" href={item.href} onClick={navigate}>View {item.label} ↗</Link> : null}<StoreMenuItems items={item.children} mode={mode} onNavigate={onNavigate} /></div>
  </details> : item.href === "#" ? <span className="store-menu-heading" key={item.id}>{item.label}</span> : <Link key={item.id} href={item.href} onClick={navigate}>{item.label}{mode === "mobile" ? <span aria-hidden="true">↗</span> : null}</Link>)}</>;
}

export function FooterMenuItems({ items }: { items: ResolvedMenuItem[] }) {
  return <>{items.map((item) => <div key={item.id} className="footer-menu-group">{item.children.length ? <>
    <h3>{item.href === "#" ? item.label : <Link prefetch={false} href={item.href}>{item.label}</Link>}</h3><FooterLinks items={item.children} />
  </> : item.href === "#" ? <h3>{item.label}</h3> : <Link prefetch={false} href={item.href}>{item.label}</Link>}</div>)}</>;
}
function FooterLinks({ items }: { items: ResolvedMenuItem[] }) {
  return <>{items.map((item) => <div className="footer-menu-link" key={item.id}>{item.href === "#" ? <strong>{item.label}</strong> : <Link prefetch={false} href={item.href}>{item.label}</Link>}{item.children.length ? <div className="footer-menu-nested"><FooterLinks items={item.children} /></div> : null}</div>)}</>;
}

export function AccountMenuItems({ items, activeHref }: { items: ResolvedMenuItem[]; activeHref: string }) {
  return <>{items.map((item) => <div key={item.id}>{item.href === "#" ? <span className="account-menu-group-label">{item.label}</span> : <Link href={item.href} className={`account-nav-item ${activeHref === item.href ? "active" : ""}`} aria-current={activeHref === item.href ? "page" : undefined}><span>{item.label}</span><span aria-hidden="true">→</span></Link>}{item.children.length ? <div className="account-menu-nested"><AccountMenuItems items={item.children} activeHref={activeHref} /></div> : null}</div>)}</>;
}
