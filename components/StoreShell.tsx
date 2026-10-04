"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { hydrateStore, refreshAccountCart, useStore } from "@/lib/store";

export function StoreShell({ children, categories }: { children: React.ReactNode; categories: { name: string; slug: string }[] }) {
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
  const preferred = ["apparel", "gifts", "phone-cases"];
  const featured = [...categories].sort((a, b) => {
    const left = preferred.indexOf(a.slug), right = preferred.indexOf(b.slug);
    return (left < 0 ? 99 : left) - (right < 0 ? 99 : right);
  }).slice(0, 3);

  return (
    <>
      <div className="bar">A little more you, in everything you do <span>✳</span> Delivery options at checkout</div>
      <header className="site">
        <div className="w hdr">
          <button className="link hamb" aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(true)}>
            <span className="menu-icon" aria-hidden="true"><i /><i /></span>
          </button>
          <Link href="/" className="logo">
            canvas<span>&</span>co.
          </Link>
          <nav className="desk">
            <Link href="/shop">Shop all</Link>
            {featured.map((item) => <Link key={item.slug} href={`/shop?category=${encodeURIComponent(item.slug)}`}>{item.name}</Link>)}
          </nav>
          <Link href="/track-order" className="header-track">Track order</Link>
          <Link href="/account" className="acct header-account">Account</Link>
          <Link href="/cart" className="header-cart">Bag <span data-cart-count aria-live="polite">{count}</span></Link>
        </div>
      </header>
      {menu ? (
        <div className="mobile-menu-layer">
          <button className="mobile-menu-scrim" aria-label="Close menu" onClick={() => setMenu(false)} />
          <nav className="mob show" aria-label="Mobile navigation">
            <div className="mob-head"><span className="logo">canvas<span>&</span>co.</span><button aria-label="Close menu" onClick={() => setMenu(false)}>×</button></div>
            <Link href="/shop" onClick={() => setMenu(false)}>Shop all <span>↗</span></Link>
            {featured.map((item) => <Link key={item.slug} href={`/shop?category=${encodeURIComponent(item.slug)}`} onClick={() => setMenu(false)}>{item.name} <span>↗</span></Link>)}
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
            <div className="footer-brand"><div className="logo">canvas<span>&</span>co.</div><p>Good things are even better when they&apos;re yours.</p></div>
            <div className="footer-links">
              <div><h3>Shop</h3><Link href="/shop">Shop all</Link>{categories.some((item) => item.slug === "gifts") ? <Link href="/shop?category=gifts">Gifts</Link> : null}<Link href="/cart">Bag</Link></div>
              <div><h3>Help</h3><Link href="/track-order">Track your order</Link><Link href="/faq">FAQ</Link><Link href="/contact">Contact us</Link></div>
              <div><h3>Company</h3><Link href="/about">About us</Link><Link href="/account">Account</Link><Link href="/admin">Admin demo</Link></div>
              <div><h3>Policies</h3><Link href="/terms-of-service">Terms of Service</Link><Link href="/shopping-policy">Shopping Policy</Link><Link href="/privacy-policy">Privacy Policy</Link><Link href="/result-policy">Result Policy</Link></div>
            </div>
          </div>
          <div className="footer-bottom"><span>© {new Date().getFullYear()} Canvas & Co.</span><span>Powered by Printine · Demo storefront</span></div>
        </div>
      </footer>
    </>
  );
}
