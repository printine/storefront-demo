import Image from "next/image";

/** Editorial personalization inspiration; actual customization starts in the shop. */
export function HeroShowcase() {
  return <div className="hero-showcase" aria-label="Personalization inspiration">
    <div className="hero-showcase__heading"><span>A little inspiration</span><span aria-hidden="true">✳</span></div>
    <div className="hero-showcase__photos">
      <figure className="hero-showcase__photo hero-showcase__photo--tote">
        <Image src="/hero/personalized-tote.webp" width={900} height={1125} preload
          alt="Canvas tote with a sun illustration and SUNDAY lettering" sizes="(max-width: 760px) 57vw, 29vw" />
        <figcaption><span>01 / Your art</span><strong>Carry your creativity.</strong></figcaption>
      </figure>
      <div className="hero-showcase__details">
        <figure className="hero-showcase__photo hero-showcase__photo--mug">
          <Image src="/hero/personalized-mug.webp" width={560} height={560} loading="eager"
            alt="Cream ceramic mug personalized with the name mila" sizes="(max-width: 760px) 32vw, 17vw" />
          <figcaption><span>02 / Your words</span><strong>A name, made special.</strong></figcaption>
        </figure>
        <figure className="hero-showcase__photo hero-showcase__photo--cap">
          <Image src="/hero/personalized-cap.webp" width={560} height={560} loading="eager"
            alt="Forest green cap with a cream M monogram" sizes="(max-width: 760px) 32vw, 17vw" />
          <figcaption><span>03 / Your initials</span><strong>All in the details.</strong></figcaption>
        </figure>
      </div>
    </div>
    <div className="hero-showcase__footer"><span className="hero-showcase__flourish" aria-hidden="true">↳</span><p>Ordinary things.<br /><em>Uniquely yours.</em></p><span className="hero-showcase__edition">Personalization<br />inspiration / 01</span></div>
  </div>;
}
