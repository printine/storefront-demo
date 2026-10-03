import Link from "next/link";
import Image from "next/image";
import { ProductArtwork } from "@/components/ProductArtwork";
import { ProductCard } from "@/components/ProductCard";
import { PRODUCTS } from "@/lib/catalog";
import { listCategories } from "@/lib/server/catalog";

const categories = [
  { label: "T-Shirts", note: "Wear your story", kind: "shirt", color: "peach" },
  { label: "Hoodies", note: "A little extra comfort", kind: "hoodie", color: "sage" },
  { label: "Mugs", note: "Make mornings yours", kind: "mug", color: "butter" },
  { label: "Bags", note: "Take it everywhere", kind: "bag", color: "lavender" },
] as const;

export default function HomePage() {
  const activeCategories = listCategories().filter((item) => item.status === "active");
  const activeNames = new Set(activeCategories.map((item) => item.name));
  return (
    <>
      <section className="home-hero">
        <div className="home-hero__copy">
          <div className="hero-copy-inner">
            <span className="ey hero-ey"><span className="sparkle">✳</span> Made by you, made for you</span>
            <h1>Everyday things.<br /><em>Extraordinary</em><br />to you.</h1>
            <p>Your favorite moments deserve more than a camera roll. Put them on something you&apos;ll reach for every day.</p>
            <div className="hero-actions">
              <Link className="btn dark hero-primary" href="/shop">Explore the shop <span aria-hidden="true">↗</span></Link>
              {activeNames.has("Gifts") ? <Link className="hero-secondary" href="/shop?category=gifts">Find a gift <span aria-hidden="true">→</span></Link> : null}
            </div>
            <div className="hero-proof"><span className="hero-proof__stars">★★★★★</span> Thoughtfully made, just for you</div>
          </div>
        </div>
        <div className="home-hero__visual" aria-label="Personalized T-shirt and phone case illustrations">
          <div className="hero-orbit hero-orbit--one" /><div className="hero-orbit hero-orbit--two" />
          <div className="hero-product hero-product--shirt"><ProductArtwork kind="shirt" large /></div>
          <div className="hero-product hero-product--phone"><ProductArtwork kind="phone" large /></div>
          <div className="hero-sticker">Your idea<br /><em>looks good</em><br />on you! <span>✳</span></div>
          <div className="hero-caption">ONE OF A KIND. JUST LIKE YOU.</div>
        </div>
      </section>

      <div className="benefit-strip">
        <div className="w benefit-strip__inner">
          <span><b>✳</b> Designed by you</span><span><b>◌</b> Made with care</span><span><b>↗</b> Delivered to your door</span>
        </div>
      </div>

      <section className="sec home-section" aria-labelledby="category-title">
        <div className="w">
          <div className="section-heading"><div><div className="ey">Find your canvas</div><h2 id="category-title">What will you make <em>yours?</em></h2></div><Link href="/shop" className="text-link">Shop all products <span aria-hidden="true">↗</span></Link></div>
          <div className="cats">
            {categories.filter((category) => activeNames.has(category.label)).map((category) => (
              <Link className={`cat cat--${category.color}`} href={`/shop?category=${encodeURIComponent(category.label)}`} key={category.label}>
                <div className="cat__art">{activeCategories.find((item) => item.name === category.label)?.imageUrl ? <Image className="cat__uploaded-image" src={activeCategories.find((item) => item.name === category.label)!.imageUrl!} alt="" fill unoptimized /> : <ProductArtwork kind={category.kind} />}</div>
                <div className="cat__bottom"><div><small>{category.note}</small><strong>{category.label}</strong></div><span aria-hidden="true">↗</span></div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="sec home-section home-section--products" aria-labelledby="popular-title">
        <div className="w">
          <div className="section-heading"><div><div className="ey">The good stuff</div><h2 id="popular-title">Made to be <em>personal.</em></h2></div><Link href="/shop" className="text-link">View the collection <span aria-hidden="true">↗</span></Link></div>
          <div className="grid home-products">{PRODUCTS.slice(0, 4).map((product) => <ProductCard key={product.id} product={product} />)}</div>
        </div>
      </section>

      <section className="how-section" aria-labelledby="how-title">
        <div className="w how-section__inner">
          <div className="how-section__intro"><div className="ey">Simple from start to finish</div><h2 id="how-title">You dream it.<br /><em>We make it real.</em></h2><p>From a first idea to your new favorite thing in a few easy steps.</p><Link href="/shop" className="btn dark">Start creating <span aria-hidden="true">↗</span></Link></div>
          <div className="how-steps">
            <div><span>01</span><strong>Choose your canvas</strong><p>Start with a tee, cozy hoodie, mug, bag, or phone case.</p></div>
            <div><span>02</span><strong>Make it yours</strong><p>Add photos, words, or artwork and preview your design.</p></div>
            <div><span>03</span><strong>We take it from here</strong><p>We print your piece with care and send it your way.</p></div>
          </div>
        </div>
      </section>
    </>
  );
}
