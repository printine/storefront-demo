import { Sparkles } from "lucide-react";

const COLORS = ["#FBBF24", "#A78BFA", "#34D399", "#60A5FA", "#F87171", "#FB923C"];

/** Match Printine's semi-design blurred preview, floating sparkles and six colored particles. */
export function EasyPreviewLoading({ image, label = "Rendering preview" }: { image?: string; label?: string }) {
  return <div className="easy-custom-preview__loading" role="status" aria-label={label}>
    {image ? <img className="easy-custom-preview__loading-image" src={image} alt="" aria-hidden="true" /> : null}
    <div className="easy-custom-preview__loading-effects" aria-hidden="true">
      <div className="easy-custom-preview__loading-wand">
        {COLORS.map((color, index) => {
          const angle = index * Math.PI * 2 / COLORS.length;
          return <span key={color} className="easy-custom-preview__loading-particle" style={{
            width: index % 2 === 0 ? 7 : 5, height: index % 2 === 0 ? 7 : 5, backgroundColor: color,
            top: "50%", left: "50%",
            marginTop: Number((32 * Math.sin(angle)).toFixed(3)), marginLeft: Number((32 * Math.cos(angle)).toFixed(3)),
            animationDelay: `${index * 0.23}s`,
          }} />;
        })}
        <Sparkles size={36} className="easy-custom-preview__loading-icon" />
      </div>
    </div>
  </div>;
}
