"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Layers } from "lucide-react";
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
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => { if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false; };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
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
  const available = update?.state === "available", failed = Boolean(error || update?.error);
  return <>
    <details ref={menu} className="product-template-menu" onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); }
    }}>
      <summary className="product-template-trigger" title="Printine template version and updates"><Layers size={14} aria-hidden="true"/><span>Template v{product.sourceVersion}</span><span className="product-template-state" data-state={available ? "available" : failed ? "error" : update?.state ?? "unknown"} aria-live="polite">{available ? "Update available" : failed ? "Check failed" : update?.state === "current" ? "Up to date" : "Not checked"}</span><ChevronDown className="product-template-chevron" size={13} aria-hidden="true"/></summary>
      <section className="product-template-panel" aria-label="Printine template updates">
        <p className="model-update-eyebrow">PRINTINE TEMPLATE</p><strong>Template v{product.sourceVersion}{available ? ` → v${update.latestVersion} available` : update?.state === "current" ? " · Up to date" : " · Update status"}</strong>
        <p>{available ? "A published update is available. Review it before upgrading your template." : "Your template stays fixed until you confirm an upgrade."}</p>
        <small>{update?.checkedAt ? `Last checked ${new Date(update.checkedAt).toLocaleString()}` : "Not checked yet"}</small>
        {failed ? <p className="err" role="alert">{error || update?.error}</p> : null}
        {disabled && available ? <p className="muted">Save your product changes before upgrading.</p> : null}
        {canWrite ? <div className="model-update-notice__actions"><button type="button" className="btn" disabled={busy} onClick={() => void check()}>{busy ? "Checking…" : "Check for updates"}</button><button type="button" className="btn primary" disabled={busy || disabled || !available} onClick={() => {
          if (menu.current) { menu.current.open = false; menu.current.querySelector("summary")?.focus(); }
          setReviewIds([product.id]);
        }}>Review upgrade</button></div> : null}
      </section>
    </details>
    {reviewIds ? <ModelUpgradeDialog productIds={reviewIds} onClose={() => setReviewIds(null)} onComplete={async () => { const data = await adminRequest<{ product: StoreProduct }>(`/products/${product.id}`); onUpgraded(data.product); }} /> : null}
  </>;
}
