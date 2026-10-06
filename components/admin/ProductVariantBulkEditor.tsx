"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { variantMeasurementFields, type VariantBulkEdit, type VariantMeasurementKey } from "@/lib/variant-bulk";

type Action = VariantBulkEdit["field"];
const labels: Record<Action, string> = { price: "Edit prices", compare: "Edit compare-at prices", sku: "Generate store SKUs", status: "Edit status", packaging: "Edit packaging measurements" };
type Props = {
  selectedIds: string[];
  total: number;
  packaging: boolean;
  busy: boolean;
  notice: string;
  onSelectAll: () => void;
  onClear: () => void;
  onApply: (ids: string[], edit: VariantBulkEdit) => void;
};

export function ProductVariantBulkEditor({ selectedIds, total, packaging, busy, notice, onSelectAll, onClear, onApply }: Props) {
  const [action, setAction] = useState<Action | null>(null);
  const [targets, setTargets] = useState<string[]>([]);
  const [operation, setOperation] = useState("set");
  const [amount, setAmount] = useState("");
  const [status, setStatus] = useState<"active" | "draft">("active");
  const [prefix, setPrefix] = useState("");
  const [start, setStart] = useState("1");
  const [fields, setFields] = useState<VariantMeasurementKey[]>([]);
  const [measurements, setMeasurements] = useState<Partial<Record<VariantMeasurementKey, string>>>({});
  const [calculateVolume, setCalculateVolume] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (action && node && !node.open) {
      node.showModal();
      node.querySelector<HTMLElement>("[data-bulk-autofocus], .product-variant-bulk-check input:not(:disabled)")?.focus();
    }
    if (!action && node?.open) node.close();
  }, [action]);
  function open(field: Action) {
    setTargets([...selectedIds]); setAction(field); setError(""); setOperation("set"); setAmount(""); setPrefix(""); setStart("1"); setStatus("active"); setFields([]); setMeasurements({}); setCalculateVolume(false);
  }
  function apply() {
    if (!action) return;
    try {
      let edit: VariantBulkEdit;
      if (action === "price" || action === "compare") edit = { field: action, value: operation === "clear" ? null : amount };
      else if (action === "status") edit = { field: action, value: status };
      else if (action === "sku") edit = { field: action, prefix, start: Number(start) };
      else edit = { field: action, values: Object.fromEntries(fields.filter(key => !calculateVolume || key !== "volumeCm3").map(key => [key, measurements[key]?.trim() || null])), calculateVolume };
      onApply(targets, edit); setAction(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Check the values before applying."); }
  }
  return <>
    <div className="product-variant-bulk-toolbar">
      <div className="product-variant-bulk-selection"><strong>{selectedIds.length} / {total} selected</strong>{selectedIds.length < total ? <button className="btn" type="button" disabled={!total || busy} onClick={onSelectAll}>Select all</button> : null}{selectedIds.length ? <button className="btn" type="button" disabled={busy} onClick={onClear}>Clear selection</button> : null}</div>
      <details className="product-variant-bulk-menu">
        <summary className="btn" aria-disabled={!selectedIds.length || busy} onClick={event => { if (!selectedIds.length || busy) event.preventDefault(); }}>Bulk edit <ChevronDown size={15} aria-hidden="true" /></summary>
        <div>{(Object.keys(labels) as Action[]).filter(key => key !== "packaging" || packaging).map(key => <button type="button" key={key} disabled={!selectedIds.length || busy} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); open(key); }}>{labels[key]}</button>)}</div>
      </details>
    </div>
    {notice ? <p className="product-variant-bulk-notice" role="status">{notice}</p> : null}
    <dialog ref={dialog} className="product-variant-bulk-dialog" aria-labelledby="variant-bulk-title" onCancel={() => setAction(null)} onClose={() => setAction(null)}>
      {action ? <form onSubmit={event => { event.preventDefault(); apply(); }}>
        <header><div><h2 id="variant-bulk-title">{labels[action]}</h2><p>Apply to {targets.length} selected variant{targets.length === 1 ? "" : "s"}.</p></div><button type="button" aria-label="Close bulk editor" onClick={() => setAction(null)}><X size={20} /></button></header>
        <div className="product-variant-bulk-body">
          {action === "price" || action === "compare" ? <>
            <label>Operation<select value={operation} onChange={event => setOperation(event.target.value)}><option value="set">Set value</option><option value="clear">Clear value</option></select></label>
            {operation === "set" ? <label>{action === "price" ? "Selling price (USD)" : "Compare-at price (USD)"}<input className="input" inputMode="decimal" data-bulk-autofocus required value={amount} placeholder="0.00" onChange={event => setAmount(event.target.value)} /><small>Use up to two decimal places. Zero is a valid price.</small></label> : <p className="product-variant-bulk-warning">{action === "price" ? "Selected prices will become empty. Active variants need a price before the product can be published." : "Compare-at prices will be removed from the selected variants."}</p>}
          </> : null}
          {action === "status" ? <label>Variant status<select data-bulk-autofocus value={status} onChange={event => setStatus(event.target.value as "active" | "draft")}><option value="active">Active</option><option value="draft">Draft</option></select><small>This changes variant availability. The product publication status is managed separately.</small></label> : null}
          {action === "sku" ? <><label>SKU prefix<input className="input" data-bulk-autofocus required maxLength={60} value={prefix} placeholder="SHOE" onChange={event => setPrefix(event.target.value)} /></label><label>Starting number<input className="input" type="number" min={1} max={999999} step={1} required value={start} onChange={event => setStart(event.target.value)} /></label><p className="product-variant-bulk-preview">Preview: <strong>{prefix.trim() || "SHOE"}-{String(Number(start) || 1).padStart(3, "0")}</strong>{targets.length > 1 ? <> … <strong>{prefix.trim() || "SHOE"}-{String((Number(start) || 1) + targets.length - 1).padStart(3, "0")}</strong></> : null}</p><p>SKUs follow the selected variants&apos; table order. Existing SKUs on these variants will be replaced.</p></> : null}
          {action === "packaging" ? <><p>Choose the fields to update. Unchecked fields keep their current values; checked fields left blank become unknown.</p><div className="product-variant-bulk-measurements">{variantMeasurementFields.map(field => <div key={field.key}><label className="product-variant-bulk-check"><input type="checkbox" checked={fields.includes(field.key)} disabled={calculateVolume && field.key === "volumeCm3"} onChange={event => setFields(current => event.target.checked ? [...current, field.key] : current.filter(key => key !== field.key))} />{field.label} ({field.unit})</label><input className="input" aria-label={`Bulk ${field.label.toLowerCase()} in ${field.unit}`} inputMode="decimal" placeholder="Unknown" disabled={!fields.includes(field.key) || (calculateVolume && field.key === "volumeCm3")} value={measurements[field.key] ?? ""} onChange={event => setMeasurements(current => ({ ...current, [field.key]: event.target.value }))} /></div>)}</div><label className="product-variant-bulk-check"><input type="checkbox" checked={calculateVolume} onChange={event => setCalculateVolume(event.target.checked)} />Calculate volume from length × width × height</label><small>Volume uses each variant&apos;s resulting dimensions. Missing dimensions leave volume unknown.</small></> : null}
          {error ? <p className="err" role="alert">{error}</p> : null}
        </div>
        <footer><span>Review the table, then Save the product.</span><button className="btn" type="button" onClick={() => setAction(null)}>Cancel</button><button className="btn primary" type="submit" disabled={busy}>Apply to {targets.length} variant{targets.length === 1 ? "" : "s"}</button></footer>
      </form> : null}
    </dialog>
  </>;
}
