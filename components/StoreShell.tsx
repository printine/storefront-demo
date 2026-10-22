"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { hydrateStore, refreshAccountCart, useStore } from "@/lib/store";
import type { StoreNavigation } from "@/lib/menus";
import { FooterMenuItems, StoreMenuItems, StoreNavigationContext } from "./StoreMenus";
import { SOURCE_CODE_URL } from "@/lib/seo";

export function StoreShell({ children, navigation }: { children: React.ReactNode; navigation: StoreNavigation }) {
  const { cart } = useStore();
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    void hydrateStore();
    const refresh = () => { if (document.visibilityState === "visible") void refreshAccountCart().catch(() => {}); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, []);

  const count = cart.reduce((n, i) => n + i.quantity, 0);

  return (
    <StoreNavigationContext.Provider value={navigation}>
      <div className="bar">Printine · Print on demand demo <span>✳</span> Customize, preview &amp; test</div>
      <header className="site">
        <div className="w hdr">
          <button className="link hamb" aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(true)}>
            <span className="menu-icon" aria-hidden="true"><i /><i /></span>
          </button>
          <Link href="/" className="logo">
            canvas<span>&</span>co.
          </Link>
          <nav className="desk" aria-label="Main navigation">
            <StoreMenuItems items={navigation.main} mode="desktop" />
          </nav>
          <Link prefetch={false} href="/track-order" className="header-track">Track order</Link>
          <Link prefetch={false} href="/account" className="acct header-account">Account</Link>
          <Link prefetch={false} href="/cart" className="header-cart">Bag <span data-cart-count aria-live="polite">{count}</span></Link>
        </div>
      </header>
      {menu ? (
        <div className="mobile-menu-layer">
          <button className="mobile-menu-scrim" aria-label="Close menu" onClick={() => setMenu(false)} />
          <nav className="mob show" aria-label="Mobile navigation">
            <div className="mob-head"><span className="logo">canvas<span>&</span>co.</span><button aria-label="Close menu" onClick={() => setMenu(false)}>×</button></div>
            <StoreMenuItems items={navigation.main} mode="mobile" onNavigate={() => setMenu(false)} />
            <div className="mob-section-label">Help & information</div>
            <Link href="/track-order" onClick={() => setMenu(false)}>Track your order <span>↗</span></Link>
            <Link href="/faq" onClick={() => setMenu(false)}>FAQ <span>↗</span></Link>
            <Link href="/about" onClick={() => setMenu(false)}>About us <span>↗</span></Link>
            <Link href="/contact" onClick={() => setMenu(false)}>Contact us <span>↗</span></Link>
            <div className="mob-foot"><Link href="/account" onClick={() => setMenu(false)}>Account</Link><Link href="/cart" onClick={() => setMenu(false)}>Bag ({count})</Link></div>
          </nav>
        </div>
      ) : null}
      <main>{children}</main>
      <footer>
        <div className="w">
          <div className="footer-top">
            <div className="footer-brand"><div className="logo">canvas<span>&</span>co.</div><p>A print on demand storefront demo by Printine. Customize products and explore test checkout.</p><a className="footer-demo-link" href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer">GitHub repository <span aria-hidden="true">↗</span></a></div>
            <div className="footer-links">
              <FooterMenuItems items={navigation.footer} />
            </div>
          </div>
          <div className="footer-bottom"><span>© {new Date().getFullYear()} Canvas & Co.</span><div className="footer-credits"><span>Demo storefront</span><a href="https://developers.printine.dev/" target="_blank" rel="noopener noreferrer">Powered by Printine <span aria-hidden="true">↗</span></a></div></div>
        </div>
      </footer>
    </StoreNavigationContext.Provider>
  );
}
