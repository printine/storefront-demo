"use client";
import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import type { StoreProduct } from "@/lib/server/products";
import type { ModelUpgradePlan } from "@/lib/server/model-version-upgrade";
import { useAdminReadOnly } from "./AdminAccess";

export function ProductModelVersion({ product, onUpgraded }: { product: StoreProduct; onUpgraded: (product: StoreProduct) => void }) {
  return useAdminReadOnly() ? <div className="product-model-version"><p><strong>Template v{product.sourceVersion}</strong></p><p className="muted">Template checks and upgrades are disabled in the read-only demo.</p></div> : <EditableProductModelVersion product={product} onUpgraded={onUpgraded} />;
}

function EditableProductModelVersion({ product, onUpgraded }: { product: StoreProduct; onUpgraded: (product: StoreProduct) => void }) {
  const [plan, setPlan] = useState<ModelUpgradePlan | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [retry, setRetry] = useState(0);
  const [canEdit, setCanEdit] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([adminRequest<ModelUpgradePlan>(`/products/${product.id}/model-version`), adminRequest<{ user: SessionUser }>("/me")])
      .then(([data, session]) => { if (active) { setPlan(data); setCanEdit((session.user.role === "owner" || session.user.role === "admin")); } })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not check template updates."); })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [product.id, product.sourceVersion, retry]);
  async function upgrade() {
    if (!plan || busy || !canEdit || plan.blockers.length) return;
    setBusy(true); setError("");
    try {
      const result = await adminRequest<{ product: StoreProduct }>(`/products/${product.id}/model-version`, { method: "POST", body: JSON.stringify(plan) });
      setConfirm(false); onUpgraded(result.product);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not upgrade the template."); }
    finally { setBusy(false); }
  }
  const newer = plan && plan.latestVersion > plan.currentVersion;
  return <div className="product-model-version">
    <p><strong>Template v{product.sourceVersion}</strong>{plan ? <span> · Latest publication v{plan.latestVersion}</span> : null}</p>
    <p className="muted">Gallery updates automatically. Your template remains fixed until you choose to upgrade.</p>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {checking ? <p className="muted" role="status">Checking template updates…</p> : null}
    {newer && plan.blockers.length ? <div role="status">{plan.blockers.map(message => <p className="err" key={message}>{message}</p>)}</div> : null}
    {newer && !plan.blockers.length ? <p className="muted">A new template is available. Your current version continues to work.</p> : null}
    <div className="product-model-version-actions"><button className="btn" type="button" disabled={busy || checking} onClick={() => { setChecking(true); setError(""); setPlan(null); setRetry(value => value + 1); }}>Check for updates</button>{newer && canEdit ? <button className="btn primary" type="button" disabled={busy || checking || plan.blockers.length > 0} onClick={() => setConfirm(true)}>Upgrade to v{plan.latestVersion}</button> : null}</div>
    {confirm && plan ? <div className="product-delete-backdrop"><div className="product-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="model-upgrade-title" onKeyDown={event => { if (event.key === "Escape" && !busy) setConfirm(false); }}>
      <h2 id="model-upgrade-title">Upgrade template v{plan.currentVersion} → v{plan.latestVersion}?</h2>
      <p>Your existing prices, store SKUs, specifications and product content will be kept.</p>
      {plan.geometryChanged ? <p>Printable areas changed in this version. New designs will use the new template.</p> : null}
      {plan.addedVariants.length ? <p>{plan.addedVariants.length} new specification(s) will be added as unpriced drafts. Set prices before activating them.</p> : null}
      <p>Saved designs and orders keep their original template version.</p>
      {error ? <p className="err" role="alert">{error}</p> : null}
      <div className="product-delete-dialog__actions"><button className="btn" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button><button className="btn primary" disabled={busy} onClick={upgrade} aria-busy={busy}>{busy ? <LoaderCircle size={15} className="editor-colors-spinner" /> : null}{busy ? "Upgrading…" : "Confirm upgrade"}</button></div>
    </div></div> : null}
  </div>;
}
