import { installReactPerformanceGuard } from "./lib/dev/react-performance";

// Runs synchronously before hydration. Production uses the native API unchanged.
if (process.env.NODE_ENV === "development") {
  installReactPerformanceGuard(performance);
}
