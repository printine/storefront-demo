import type { StoreProduct } from "@/lib/types";

export function ProductArtwork({ kind, large = false }: { kind: StoreProduct["cardKind"]; large?: boolean }) {
  return (
    <div className={`product-art product-art--${kind}${large ? " product-art--large" : ""}`} role="img" aria-label={`${kind} product illustration`}>
      <div className="product-art__halo" />
      {kind === "shirt" ? (
        <div className="art-tee"><span>MAKE<br /><em>it</em> YOURS.</span></div>
      ) : kind === "hoodie" ? (
        <div className="art-hoodie"><span>good things<br />take shape</span><i /></div>
      ) : kind === "mug" ? (
        <div className="art-mug"><span>your daily<br /><em>moment.</em></span></div>
      ) : kind === "bag" ? (
        <div className="art-tote"><span>carry<br /><em>good</em><br />things.</span></div>
      ) : (
        <div className="art-phone"><span className="art-phone__camera"><i /><i /></span><span className="art-phone__print">A little<br /><em>love</em><br />everywhere.</span></div>
      )}
    </div>
  );
}
