import type { BasePlate } from "@printine/pod-editor";
import { BLEND_MODES_MAP } from "@printine/pod-editor/engine/constants";

type RenderView = BasePlate["renders"][number];
const normalizedViews = new WeakMap<RenderView, RenderView>();

/**
 * SemiRenderer's string-to-Pixi conversion misses `normal` because Pixi NORMAL
 * is 0 and its internal truthiness check drops that mapped value. Give only
 * SemiRenderer a numeric copy; keep the editor's original Model data intact.
 */
export function semiRendererView(view: RenderView): RenderView {
  const cached = normalizedViews.get(view);
  if (cached) return cached;
  const normalized: RenderView = {
    ...view,
    render_areas: view.render_areas.map((area) => {
      const transform = area.texture_transform;
      const mode = transform?.blendMode;
      if (typeof mode !== "string" || !Object.prototype.hasOwnProperty.call(BLEND_MODES_MAP, mode)) return area;
      return {
        ...area, texture_transform: {
          ...transform,
          blendMode: BLEND_MODES_MAP[mode as keyof typeof BLEND_MODES_MAP]
        }
      };
    }),
  };
  normalizedViews.set(view, normalized);
  return normalized;
}
