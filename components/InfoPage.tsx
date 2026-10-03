import Link from "next/link";

export function InfoPage({
  eyebrow,
  title,
  lead,
  children,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  children: React.ReactNode;
}) {
  return (
    <div className="info-page">
      <section className="info-intro">
        <div className="w">
          <div className="ey">{eyebrow}</div>
          <h1>{title}</h1>
          <p>{lead}</p>
        </div>
      </section>
      <div className="w info-layout">
        <article className="info-body">{children}</article>
        <aside className="info-aside">
          <span className="ey">Here to help</span>
          <h2>Need a hand?</h2>
          <p>Find answers or check the progress of a demo order.</p>
          <Link href="/faq">Visit the FAQ <span aria-hidden="true">↗</span></Link>
          <Link href="/track-order">Track your order <span aria-hidden="true">↗</span></Link>
          <Link href="/contact">Contact us <span aria-hidden="true">↗</span></Link>
        </aside>
      </div>
    </div>
  );
}
