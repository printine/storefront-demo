export function ProductGridLoading({ home = false }: { home?: boolean }) {
  return <section className={`w catalog-loading${home ? " catalog-loading--home" : ""}`} role="status" aria-label="Loading products">
    <span className="sr-only">Loading products…</span>
    <div className="catalog-loading__heading" aria-hidden="true" />
    <div className="grid" aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <div className="catalog-loading__card" key={index}><div className="pi" /><div /><div /></div>)}</div>
  </section>;
}

export function ProductDetailLoading() {
  return <section className="w catalog-loading" role="status" aria-label="Loading product">
    <span className="sr-only">Loading product…</span>
    <div className="product-detail-loading" aria-hidden="true"><div className="product-detail-loading__image" /><div><div className="catalog-loading__heading" /><div className="catalog-loading__heading" /><div className="catalog-loading__heading" /></div></div>
  </section>;
}
