/** Cosmetic feedback only: call after the cart has accepted the item. */
export function animateAddToBag(source: HTMLElement | null) {
  const badge = document.querySelector<HTMLElement>("[data-cart-count]");
  if (!source?.isConnected || !badge || window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    typeof source.animate !== "function") return;

  const start = source.getBoundingClientRect();
  const end = badge.getBoundingClientRect();
  if (!start.width || !end.width) return;
  const originX = start.left + start.width / 2;
  const originY = start.top + start.height / 2;
  const deltaX = end.left + end.width / 2 - originX;
  const deltaY = end.top + end.height / 2 - originY;
  const controlX = deltaX * .2;
  const controlY = Math.min(-80, deltaY * .65);
  const dot = document.createElement("span");
  dot.className = "cart-fly-dot";
  dot.setAttribute("aria-hidden", "true");
  dot.style.left = `${originX - 9}px`;
  dot.style.top = `${originY - 9}px`;
  document.body.append(dot);

  try {
    const frames = Array.from({ length: 21 }, (_, index) => {
      const t = index / 20;
      const x = 2 * (1 - t) * t * controlX + t * t * deltaX;
      const y = 2 * (1 - t) * t * controlY + t * t * deltaY;
      const scale = .8 + Math.sin(Math.PI * t) * .35 - t * .45;
      return { transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`, opacity: 1 - t * .2, offset: t };
    });
    const flight = dot.animate(frames, { duration: 760, easing: "cubic-bezier(.3, .05, .65, 1)", fill: "forwards" });
    void flight.finished.then(() => {
      dot.remove();
      if (badge.isConnected) badge.animate([
        { transform: "scale(1)" }, { transform: "scale(1.3)" }, { transform: "scale(1)" },
      ], { duration: 300, easing: "ease-out" });
    }, () => dot.remove()).catch(() => dot.remove());
  } catch {
    // An unsupported or interrupted animation must never report a cart failure.
    dot.remove();
  }
}
