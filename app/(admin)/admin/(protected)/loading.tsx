export default function AdminLoading() {
  return <section aria-busy="true" aria-label="Loading admin page">
    <div className="head"><div><div className="eyebrow">STORE ADMIN</div><h1>Loading…</h1><p className="muted" role="status">Preparing your workspace.</p></div></div>
    <div className="panel" aria-hidden="true" style={{ padding: 24 }}>
      {Array.from({ length: 6 }, (_, index) => <div key={index} style={{ height: 22, maxWidth: index % 2 ? "78%" : "94%", margin: "18px 0", borderRadius: 6, background: "#eef1ef" }} />)}
    </div>
  </section>;
}
