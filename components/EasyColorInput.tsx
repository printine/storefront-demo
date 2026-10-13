"use client";

import { easyPickerColor } from "@/lib/easy-preview";

/** Mirrors Printine's native color input: rainbow palette entry or a solid element swatch. */
export function EasyColorInput({ label, value, palette = false, onChange }: {
  label: string; value?: unknown; palette?: boolean; onChange: (color: string) => void;
}) {
  const rainbow = palette || !value;
  return <label className={`easy-custom-product__color-input${rainbow ? " is-rainbow" : ""}${palette ? " is-palette" : ""}`}
    style={rainbow ? undefined : { backgroundColor: String(value) }}>
    {palette ? <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="white" strokeWidth="1.16667" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m10.5 1.167 2.333 2.333M9.918 4.083l1.75-1.75M11.084 5.25l-6.008 6.009c-.584.583-1.459.583-1.984 0l-.35-.35c-.583-.584-.583-1.459 0-1.984L8.751 2.917M5.25 6.417l2.333 2.333M2.918 11.083l-1.75 1.75M8.168 2.333l3.5 3.5" />
    </svg> : null}
    <input type="color" value={easyPickerColor(value)} aria-label={label} onInput={event => onChange(event.currentTarget.value)} />
  </label>;
}
