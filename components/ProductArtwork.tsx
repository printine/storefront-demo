import type { ArtworkKind } from "@/lib/types";

const artworkKeywords: [ArtworkKind, RegExp][] = [
  ["hoodie", /hoodie|sweatshirt|pullover|卫衣|连帽/i],
  ["shirt", /t-?shirt|\btee\b|apparel|shirt|polo|top|短袖|t恤|上衣|服装/i],
  ["mug", /mug|cup|tumbler|bottle|杯|壶/i],
  ["bag", /bag|tote|backpack|pouch|包|袋/i],
  ["phone", /phone|case|iphone|samsung|手机|壳/i],
  ["notebook", /notebook|journal|planner|diary|book|stationery|笔记|本子|手帐/i],
  ["cap", /\bcap\b|\bhat\b|beanie|bucket|帽/i],
];

export function artworkKindFor(...hints: (string | undefined | null)[]): ArtworkKind {
  const text = hints.filter(Boolean).join(" ");
  return artworkKeywords.find(([, pattern]) => pattern.test(text))?.[0] ?? "canvas";
}

export function ProductArtwork({ kind, large = false }: { kind: ArtworkKind; large?: boolean }) {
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
      ) : kind === "notebook" ? (
        <div className="art-notebook"><span>ideas<br /><em>start</em><br />here.</span></div>
      ) : kind === "cap" ? (
        <div className="art-cap"><span className="art-cap__crown"><em>yours</em></span><span className="art-cap__brim" /></div>
      ) : kind === "canvas" ? (
        <div className="art-canvas"><span>your<br /><em>design</em><br />here.</span></div>
      ) : (
        <div className="art-phone"><span className="art-phone__camera"><i /><i /></span><span className="art-phone__print">A little<br /><em>love</em><br />everywhere.</span></div>
      )}
    </div>
  );
}

export function ProductPlaceholder({ title, hints = [], large = false, className = "" }: { title: string; hints?: (string | undefined | null)[]; large?: boolean; className?: string }) {
  return <div className={`product-placeholder ${className}`.trim()} aria-hidden="true"><ProductArtwork kind={artworkKindFor(title, ...hints)} large={large} /></div>;
}
