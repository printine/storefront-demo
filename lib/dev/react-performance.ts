const guardMarker = Symbol.for("printine.react-performance-guard");

/** Next 16.3.5's RSC debug profiler clamps start times, but some error/abort
 * tracks still pass an end time from before the browser's time origin.
 * Clip only those React debug measurements to the browser's visible interval.
 */
export function installReactPerformanceGuard(timing: Pick<Performance, "measure">) {
  const original = timing.measure;
  if (Reflect.get(original, guardMarker)) return;

  const guarded: Performance["measure"] = function (this: Performance, ...args: Parameters<Performance["measure"]>) {
    const [name, options] = args;
    if (name.startsWith("\u200b") && options && typeof options === "object") {
      const detail: unknown = options.detail;
      const devtools = detail && typeof detail === "object" && "devtools" in detail ? detail.devtools : null;
      const reactTrack = devtools && typeof devtools === "object" && (
        ("trackGroup" in devtools && devtools.trackGroup === "Server Components ⚛") ||
        ("track" in devtools && devtools.track === "Server Requests ⚛")
      );
      const beforeOrigin = (time: unknown): time is number => typeof time === "number" && Number.isFinite(time) && time < 0;
      if (reactTrack && (beforeOrigin(options.start) || beforeOrigin(options.end))) {
        args[1] = {
          ...options,
          ...(beforeOrigin(options.start) ? { start: 0 } : {}),
          ...(beforeOrigin(options.end) ? { end: 0 } : {}),
        };
      }
    }
    return Reflect.apply(original, this, args) as PerformanceMeasure;
  };
  Object.defineProperty(guarded, guardMarker, { value: true });
  timing.measure = guarded;
}
