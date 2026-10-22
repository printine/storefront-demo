import { Suspense } from "react";
import Link from "next/link";
import { ProductGridLoading } from "@/components/ProductGridLoading";
import Image from "next/image";
import { artworkKindFor, ProductArtwork, ProductPlaceholder } from "@/components/ProductArtwork";
import { StorefrontProductCard } from "@/components/StorefrontProductCard";
import { HeroShowcase } from "@/components/HeroShowcase";
import { stripeCheckoutEnabled } from "@/lib/server/stripe";
import { listCategories, listCollections } from "@/lib/server/catalog";
import { publishedStorefrontProducts } from "@/lib/server/products";
import { storefrontProduct } from "@/lib/storefront-products";
import { canonicalUrl, pageMetadata, SITE_DESCRIPTION, SITE_NAME, SOURCE_CODE_URL } from "@/lib/seo";

const tileColors = ["peach", "sage", "butter", "lavender"] as const;

export const dynamic = "force-dynamic";
export const metadata = pageMetadata("Print on Demand Demo", SITE_DESCRIPTION, "/", { home: true });

export default function HomePage() {
  const activeCategories = listCategories().filter((item) => item.status === "active");
  const homeCategories = activeCategories.filter((item) => !item.parentId).slice(0, 4);
  const stripe = stripeCheckoutEnabled();
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: SITE_NAME, alternateName: "Printine Print on Demand Demo", url: canonicalUrl("/"), description: SITE_DESCRIPTION }).replace(/</g, "\\u003c") }} />
      <section className="home-hero">
        <div className="home-hero__copy">
          <div className="hero-copy-inner">
            <span className="ey hero-ey"><span className="sparkle">✳</span> Printine · Personalize the everyday</span>
            <h1>Your ideas.<br /><em>Made personal.</em></h1>
            <p>Turn a favorite photo, a name, or a little inspiration into something you’ll love to wear, carry, or give.</p>
            <div className="hero-actions">
              <Link className="btn dark hero-primary" href="/shop">Find your canvas <span aria-hidden="true">↗</span></Link>
              {SOURCE_CODE_URL ? <a className="hero-secondary" href={SOURCE_CODE_URL}>View on GitHub <span aria-hidden="true">↗</span></a> : <Link className="hero-secondary" href="/about">About this demo <span aria-hidden="true">→</span></Link>}
            </div>
            <ul className="hero-proof">
              <li><b>01</b> Pick a product</li>
              <li><b>02</b> Make it yours</li>
              <li><b>03</b> Preview your design</li>
            </ul>
            <small className="hero-demo-note">Explore the Printine demo · {stripe ? "Stripe test payments" : "Test checkout"}</small>
          </div>
        </div>
        <div className="home-hero__visual">
          <HeroShowcase />
        </div>
      </section>

      <div className="benefit-strip">
        <div className="w benefit-strip__inner">
          <span><b>✳</b> Customize a product</span><span><b>◌</b> Preview your design</span><span><b>↗</b> {stripe ? "Pay with Stripe test mode" : "Try test checkout"}</span>
        </div>
      </div>

      {homeCategories.length ? <section className="sec home-section" aria-labelledby="category-title">
        <div className="w">
          <div className="section-heading"><div><div className="ey">Find your canvas</div><h2 id="category-title">What will you make <em>yours?</em></h2></div><Link href="/shop" className="text-link">Shop all products <span aria-hidden="true">↗</span></Link></div>
          <div className="cats">
            {homeCategories.map((category, index) => (
              <Link className={`cat cat--${tileColors[index % tileColors.length]}`} href={`/shop?category=${encodeURIComponent(category.slug)}`} key={category.id}>
                <div className="cat__art" aria-hidden="true">{category.imageUrl ? <Image className="cat__uploaded-image" src={category.imageUrl} alt="" fill unoptimized /> : <ProductArtwork kind={artworkKindFor(category.name, category.slug)} />}</div>
                <div className="cat__bottom"><div><small>Explore category</small><strong>{category.name}</strong></div><span aria-hidden="true">↗</span></div>
              </Link>
            ))}
          </div>
        </div>
      </section> : null}

      <Suspense fallback={<ProductGridLoading home />}>
        <HomeCatalog />
      </Suspense>

      <section className="how-section" aria-labelledby="how-title">
        <div className="w how-section__inner">
          <div className="how-section__intro"><div className="ey">Explore print on demand</div><h2 id="how-title">Try the complete<br /><em>POD journey.</em></h2><p>See how product customization, design previews and checkout fit together in one interactive storefront.</p><Link href="/shop" className="btn dark">Start creating <span aria-hidden="true">↗</span></Link></div>
          <div className="how-steps">
            <div><span>01</span><strong>Choose your canvas</strong><p>Start with a tee, cozy hoodie, mug, bag, or phone case.</p></div>
            <div><span>02</span><strong>Make it yours</strong><p>Add photos, words, or artwork and preview your design.</p></div>
            <div><span>03</span><strong>Explore test checkout</strong><p>{stripe ? "Choose delivery and pay with a Stripe test card. No real money is charged and production runs in Printine Sandbox." : "Choose delivery options and save a test order. No payment is collected and no real production is arranged."}</p></div>
          </div>
        </div>
      </section>
    </>
  );
}

function HomeCatalog() {
  const products = publishedStorefrontProducts().map(storefrontProduct).filter((item) => item !== null);
  const featuredCollections = listCollections().filter((item) => item.status === "active" && products.some((product) => product.collectionIds.includes(item.id))).slice(0, 4);
  return <>
      {featuredCollections.length ? <section className="home-collection-section" aria-labelledby="collection-title"><div className="w"><div className="section-heading"><div><div className="ey">Curated for you</div><h2 id="collection-title">Explore our <em>collections.</em></h2></div></div><div className="collection-cards">{featuredCollections.map((collection) => {
        const items = products.filter((product) => product.collectionIds.includes(collection.id));
        return <Link className="collection-card" href={`/shop?collection=${encodeURIComponent(collection.slug)}`} key={collection.id}>
          <div className="collection-card__stack" aria-hidden="true">{collection.imageUrl
            ? <span className="collection-card__thumb"><Image src={collection.imageUrl} alt="" fill unoptimized /></span>
            : items.slice(0, 3).map((product) => <span className="collection-card__thumb" key={product.id}>{product.imageUrl ? <Image src={product.imageUrl} alt="" fill unoptimized /> : <ProductPlaceholder title={product.title} />}</span>)}</div>
          <div className="collection-card__body"><strong>{collection.name}</strong><small>{items.length} {items.length === 1 ? "product" : "products"}</small></div>
          <span className="collection-card__arrow" aria-hidden="true">↗</span>
        </Link>;
      })}</div></div></section> : null}

      <section className="sec home-section home-section--products" aria-labelledby="popular-title">
        <div className="w">
          <div className="section-heading"><div><div className="ey">The good stuff</div><h2 id="popular-title">Fresh from the <em>shop.</em></h2></div><Link href="/shop" className="text-link">Shop all products <span aria-hidden="true">↗</span></Link></div>
          {products.length ? <div className="grid home-products">{products.slice(0, 4).map((product) => <StorefrontProductCard key={product.id} product={product} />)}</div> : <div className="shop-empty"><h3>New products are on the way.</h3><p>Check back soon to see what you can make yours.</p></div>}
        </div>
      </section>

  </>;
}
