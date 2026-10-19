import { ShopHeading } from "./ShopHeading";

function CardSkeletons({ count = 4 }: { count?: number }) {
  return <div className="grid" aria-hidden="true">{Array.from({ length: count }, (_, index) => <div className="catalog-loading__card" key={index}>
    <div className="pi skeleton" /><div className="skeleton skeleton--line" /><div className="skeleton skeleton--line skeleton--short" /><div className="skeleton skeleton--price" />
  </div>)}</div>;
}

export function ProductGridLoading({ home = false }: { home?: boolean }) {
  return <section className={`w catalog-loading${home ? " catalog-loading--home" : ""}`} role="status" aria-label="Loading products" aria-busy="true">
    <span className="sr-only">Loading products…</span>
    <div className="skeleton catalog-loading__heading" aria-hidden="true" />
    <CardSkeletons />
  </section>;
}

export function ShopPageLoading() {
  return <section className="w catalog-loading catalog-loading--shop" role="status" aria-label="Loading shop" aria-busy="true">
    <span className="sr-only">Loading products…</span>
    <div aria-hidden="true"><ShopHeading />
      <div className="catalog-loading__filters">{Array.from({ length: 6 }, (_, index) => <span className="skeleton skeleton--pill" key={index} />)}</div>
      <div className="catalog-loading__controls"><span className="skeleton skeleton--pill" /><span className="skeleton skeleton--pill" /><span className="skeleton skeleton--pill" /></div>
      <div className="skeleton skeleton--line skeleton--short catalog-loading__count" />
    </div>
    <CardSkeletons count={8} />
  </section>;
}

export function ProductDetailLoading() {
  return <section className="w printine-store-detail catalog-loading catalog-loading--detail" role="status" aria-label="Loading product" aria-busy="true">
    <span className="sr-only">Loading product…</span>
    <div className="skeleton skeleton--line skeleton--short product-detail-loading__back" aria-hidden="true" />
    <div className="printine-store-detail__grid product-detail-loading" aria-hidden="true">
      <div><div className="product-detail-loading__image skeleton" /><div className="product-detail-loading__thumbnails">{Array.from({ length: 4 }, (_, index) => <span className="skeleton" key={index} />)}</div></div>
      <div className="product-detail-loading__summary">
        <div className="skeleton skeleton--line skeleton--short" /><div className="skeleton product-detail-loading__title" /><div className="skeleton product-detail-loading__title skeleton--short" />
        <div className="skeleton skeleton--price" /><div className="skeleton skeleton--line skeleton--short" />
        <div className="catalog-loading__filters"><span className="skeleton skeleton--pill" /><span className="skeleton skeleton--pill" /><span className="skeleton skeleton--pill" /></div>
        <div className="skeleton product-detail-loading__button" />
        <div className="product-detail-loading__description">{Array.from({ length: 5 }, (_, index) => <div className={`skeleton skeleton--line${index === 4 ? " skeleton--short" : ""}`} key={index} />)}</div>
      </div>
    </div>
  </section>;
}
