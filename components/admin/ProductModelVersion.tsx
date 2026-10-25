"use client";
import { useEffect, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { ModelUpdateMap, ModelUpdateStatus } from "@/lib/admin/model-updates";
import type { StoreProduct } from "@/lib/server/products";
import { useAdminCanWrite } from "./AdminAccess";
import { ModelUpgradeDialog } from "./ModelUpgradeDialog";

export function ModelUpdateBadge({ update }: { update?: ModelUpdateStatus }) {
  if (!update) return null;
  return <span className="model-update-badge" data-state={update.state} title={update.checkedAt ? `Last checked ${new Date(update.checkedAt).toLocaleString()}${update.error ? ` · ${update.error}` : ""}` : update.error ?? "Not checked yet"}>
    {update.state === "available" ? `Update v${update.latestVersion}` : update.state === "current" ? `v${update.currentVersion} · Up to date` : update.state === "error" ? "Check failed" : "Not checked"}
  </span>;
}
export function ProductModelVersion({ product, onUpgraded, disabled = false }: { product: StoreProduct; onUpgraded: (product: StoreProduct) => void; disabled?: boolean }) {
  const canWrite = useAdminCanWrite(), [update, setUpdate] = useState<ModelUpdateStatus | undefined>(), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [reviewIds, setReviewIds] = useState<string[] | null>(null);
  useEffect(() => {
    let active = true;
    adminRequest<{ updates: ModelUpdateMap }>(`/products/model-updates?productId=${encodeURIComponent(product.id)}`).then(async data => {
      if (active) setUpdate(data.updates[product.id]);
      if (canWrite && data.updates[product.id]?.needsCheck) {
        const checked = await adminRequest<{ updates: ModelUpdateMap }>("/products/model-updates", { method: "POST", body: JSON.stringify({ action: "check", productIds: [product.id] }) });
        if (active) setUpdate(checked.updates[product.id]);
      }
    }).catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [product.id, product.sourceVersion, canWrite]);
  async function check() {
    setBusy(true); setError("");
    try { const data = await adminRequest<{ updates: ModelUpdateMap }>("/products/model-updates", { method: "POST", body: JSON.stringify({ action: "check", productIds: [product.id], force: true }) }); setUpdate(data.updates[product.id]); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not check for updates."); }
    finally { setBusy(false); }
  }
  return <section className="model-update-notice" data-state={update?.state ?? "unknown"} aria-label="Printine template updates">
    <div><p className="model-update-eyebrow">PRINTINE TEMPLATE</p><strong aria-live="polite">Template v{product.sourceVersion}{update?.state === "available" ? ` → v${update.latestVersion} available` : update?.state === "current" ? " · Up to date" : " · Update status"}</strong>
      <p>{update?.state === "available" ? "A published update is available. Review it before upgrading your template." : "Your template stays fixed until you confirm an upgrade."}</p>
      <small>{update?.checkedAt ? `Last checked ${new Date(update.checkedAt).toLocaleString()}` : "Not checked yet"}</small>
      {update?.error || error ? <p className="err" role="alert">{error || update?.error}</p> : null}
      {disabled && update?.state === "available" ? <p className="muted">Save your product changes before upgrading.</p> : null}
    </div>
    {canWrite ? <div className="model-update-notice__actions"><button type="button" className="btn" disabled={busy} onClick={() => void check()}>{busy ? "Checking…" : "Check for updates"}</button><button type="button" className="btn primary" disabled={busy || disabled || update?.state !== "available"} onClick={() => setReviewIds([product.id])}>Review upgrade</button></div> : null}
    {reviewIds ? <ModelUpgradeDialog productIds={reviewIds} onClose={() => setReviewIds(null)} onComplete={async () => { const data = await adminRequest<{ product: StoreProduct }>(`/products/${product.id}`); onUpgraded(data.product); }} /> : null}
  </section>;
}
