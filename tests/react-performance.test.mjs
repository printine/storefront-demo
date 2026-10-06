import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { installReactPerformanceGuard } from "../lib/dev/react-performance.ts";

const reactOptions = (start, end) => ({ start, end, detail: { devtools: { trackGroup: "Server Components ⚛", properties: [["Error", "Original server error"]] } } });
const fixture = () => {
  const timing = { measure: performance.measure.bind(performance) };
  installReactPerformanceGuard(timing);
  return timing;
};

test("the Dashboard profiler regression is reproduced by native timing and guarded without hiding its error detail", () => {
  const options = reactOptions(0, -10);
  assert.throws(() => performance.measure("\u200bDashboardPage", options), /timestamp/);
  const result = fixture().measure("\u200bDashboardPage", options);
  assert.equal(result.startTime, 0);
  assert.equal(result.duration, 0);
  assert.deepEqual(result.detail, options.detail);
  assert.equal(options.end, -10); // Do not mutate React's original debug information.
});

test("negative React start times are clipped while valid timing and measure overloads remain unchanged", () => {
  const timing = fixture();
  const clipped = timing.measure("\u200bLayout", reactOptions(-10, 15));
  assert.equal(clipped.startTime, 0);
  assert.equal(clipped.duration, 15);
  const valid = timing.measure("\u200bDashboardPage", reactOptions(2, 7));
  assert.equal(valid.startTime, 2);
  assert.equal(valid.duration, 5);
  performance.mark("guard-test-start", { startTime: 3 });
  performance.mark("guard-test-end", { startTime: 8 });
  assert.equal(timing.measure("ordinary measure", "guard-test-start", "guard-test-end").duration, 5);
  performance.clearMarks("guard-test-start");
  performance.clearMarks("guard-test-end");
});

test("the guard does not suppress invalid application timing or other framework errors", () => {
  const timing = fixture();
  assert.throws(() => timing.measure("application", reactOptions(0, -1)), /timestamp/);
  assert.throws(() => timing.measure("\u200bApplication", { start: 0, end: -1 }), /timestamp/);
  assert.throws(() => timing.measure("\u200bDashboardPage", { start: "missing-debug-mark", end: 1, detail: reactOptions(0, 0).detail }), /mark/);
  assert.throws(() => timing.measure("\u200bDashboardPage", { ...reactOptions(0, 1), duration: 1 }), /start.*end.*duration/);
});

test("React server-request profiling has the same narrow protection and hot reload cannot stack wrappers", () => {
  const timing = fixture();
  const installed = timing.measure;
  installReactPerformanceGuard(timing);
  assert.equal(timing.measure, installed);
  assert.equal(timing.measure("\u200bfetch", { start: 0, end: -2, detail: { devtools: { track: "Server Requests ⚛" } } }).duration, 0);
});

test("client instrumentation installs the workaround only in development", () => {
  const source = ts.transpileModule(readFileSync("instrumentation-client.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  for (const environment of ["development", "production", "test"]) {
    let calls = 0;
    vm.runInNewContext(source, {
      exports: {}, performance: {}, process: { env: { NODE_ENV: environment } },
      require: () => ({ installReactPerformanceGuard: () => { calls++; } }),
    });
    assert.equal(calls, environment === "development" ? 1 : 0);
  }
});
