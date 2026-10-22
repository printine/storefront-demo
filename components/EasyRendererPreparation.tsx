"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import type { BasePlate } from "@printine/pod-editor";

const Renderer = dynamic(() => import("@printine/pod-editor/semi-renderer")
  .then(module => module.PrintineSemiRenderer).catch(() => () => null), { ssr: false });
const EMPTY_VIEW: BasePlate["renders"][number] = { id: -1, image: "", render_areas: [] };
const EMPTY_DATA = {};

/** Load the browser-only SDK during live metadata checks, without fetching assets. */
export function EasyRendererPreparation() {
  const [ready, setReady] = useState(false);
  const prepared = useCallback(() => setReady(true), []);
  // A paused empty renderer only loads its code. Release it once the module is
  // ready; the gallery owns the actual canvas, resource session and document.
  return ready ? null : <div className="full-custom-page__render-capture" aria-hidden="true">
    <Renderer render={EMPTY_VIEW} designData={EMPTY_DATA} enabled={false}
      renderer="pixel-map" onLoadingChange={prepared} />
  </div>;
}
