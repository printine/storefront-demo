"use client";

import { createContext, useContext, useState, type CSSProperties, type ReactNode } from "react";
import type { VariantTint } from "@/lib/variant-tint";

const SetTintContext = createContext<(tint: VariantTint | null) => void>(() => {});

export function useSetVariantTint() {
  return useContext(SetTintContext);
}

export function VariantTintScope({ className, initial, children }: { className: string; initial: VariantTint | null; children: ReactNode }) {
  const [tint, setTint] = useState(initial);
  const style = tint ? { "--art-tint": tint.fill, "--art-ink": tint.ink } as CSSProperties : undefined;
  return <SetTintContext.Provider value={setTint}>
    <div className={tint ? `${className} has-art-tint` : className} style={style}>{children}</div>
  </SetTintContext.Provider>;
}
