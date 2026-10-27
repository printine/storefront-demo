"use client";
import { useEffect, useRef, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { ModelUpdateReview, ModelUpgradeOutcome } from "@/lib/admin/model-updates";

type Props = { productIds: string[]; onClose: () => void; onComplete: (items: ModelUpgradeOutcome[]) => void | Promise<void> };
const eligible = (row: ModelUpdateReview) => Boolean(row.sourceId && row.plan && row.plan.latestVersion > row.plan.currentVersion && !row.plan.blockers.length && !row.error);
export function ModelUpgradeDialog({ productIds, onClose, onComplete }: Props) {
  const [reviews, setReviews] = useState<ModelUpdateReview[]>([]), [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [results, setResults] = useState<ModelUpgradeOutcome[]>([]), [retry, setRetry] = useState(0);
  const dialog = useRef<HTMLDivElement>(null), pending = useRef(false);
  useEffect(() => {
    let active = true;
    adminRequest<{ reviews: ModelUpdateReview[] }>("/products/model-updates", { method: "POST", body: JSON.stringify({ action: "review", productIds }) })
      .then(data => { if (active) { setReviews(data.reviews); setSelected(data.reviews.filter(eligible).map(row => row.productId)); } })
      .catch(cause => { if (active) setError(cause.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [productIds, retry]);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  async function confirm() {
    if (pending.current || !selected.length) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const items = reviews.filter(row => eligible(row) && selected.includes(row.productId)).map(row => ({ productId: row.productId, sourceId: row.sourceId!,
        currentVersion: row.plan!.currentVersion, latestVersion: row.plan!.latestVersion, fingerprint: row.plan!.fingerprint }));
      const response = await adminRequest<{ items: ModelUpgradeOutcome[] }>("/products/model-updates", { method: "POST", body: JSON.stringify({ action: "confirm", items }) });
      setResults(response.items); setSelected([]);
      await onComplete(response.items);
      if (response.items.every(item => item.outcome !== "failed")) onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Result unknown. Refresh before retrying; completed upgrades will be skipped."); }
    finally { pending.current = false; setBusy(false); }
  }
  return <div className="product-delete-backdrop model-upgrade-backdrop"><div ref={dialog} className="model-upgrade-dialog" role="dialog" aria-modal="true" aria-labelledby="model-upgrade-title" tabIndex={-1} onKeyDown={event => {
    if (event.key === "Escape" && !busy) onClose();
    if (event.key === "Tab") {
      const controls = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[href],[tabindex="0"]');
      if (!controls?.length) { event.preventDefault(); return; }
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus(); }
    }
  }}>
    <div className="model-upgrade-dialog__head"><div><p className="model-update-eyebrow">PRINTINE · TEMPLATE UPDATES</p><h2 id="model-upgrade-title">Review template upgrades</h2></div><button type="button" className="btn" onClick={onClose} disabled={busy} aria-label="Close upgrade review">×</button></div>
    <p>Your prices, store SKUs and product content are kept. Existing saved designs and orders retain their original template version.</p>
    <p className="muted">New designs use the upgraded template. Added specifications start as unpriced drafts; incompatible mappings are excluded.</p>
    {loading ? <p role="status">Comparing published templates…</p> : <div className="model-upgrade-dialog__rows">{reviews.map(row => <label className="model-upgrade-review" key={row.productId}>
      <input type="checkbox" aria-label={`Upgrade ${row.title}`} disabled={busy || !eligible(row) || results.length > 0} checked={selected.includes(row.productId)} onChange={event => setSelected(ids => event.target.checked ? [...ids, row.productId] : ids.filter(id => id !== row.productId))} />
      <span><strong>{row.title}</strong>{row.plan ? <span className="model-upgrade-review__versions">v{row.plan.currentVersion} → v{row.plan.latestVersion}</span> : null}
        {row.error ? <span className="err">{row.error}</span> : row.plan ? <>
          {row.plan.latestVersion === row.plan.currentVersion ? <span className="muted">Already up to date.</span> : null}
          {row.plan.geometryChanged ? <span>Printable areas changed. New designs will use the new geometry.</span> : null}
          {row.plan.addedVariants.length ? <span>{row.plan.addedVariants.length} new specification(s), added as unpriced drafts.</span> : null}
          {row.plan.blockers.map(message => <span className="err" key={message}>{message}</span>)}
        </> : null}
        {results.find(item => item.productId === row.productId)?.error ? <span className="err">{results.find(item => item.productId === row.productId)?.error}</span> : null}
      </span></label>)}</div>}
    {error ? <p className="err" role="alert">{error}</p> : null}
    {results.length ? <p role="status">{results.filter(item => item.outcome === "updated").length} upgraded · {results.filter(item => item.outcome === "unchanged").length} already updated · {results.filter(item => item.outcome === "failed").length} failed</p> : null}
    <div className="model-upgrade-dialog__actions"><button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
      {error || reviews.some(item => item.error) || results.some(item => item.outcome === "failed") ? <button type="button" className="btn" disabled={busy} onClick={() => { setLoading(true); setError(""); setResults([]); setRetry(value => value + 1); }}>Review again</button> : null}
      <button type="button" className="btn primary" disabled={busy || loading || !selected.length} onClick={() => void confirm()}>{busy ? "Upgrading…" : `Confirm upgrade (${selected.length})`}</button>
    </div>
  </div></div>;
}
