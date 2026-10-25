"use client";

import Link from "next/link";
import { ArrowLeft, Calculator, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import { calculateDefaultPrice, parsePricingRules, type PricingRules, type PricingRounding, type PricingSettings as PricingConfiguration } from "@/lib/pricing";
import { DemoPrivateNotice, useAdminCanWrite, useAdminReadOnly } from "./AdminAccess";
import styles from "./PricingSettings.module.css";

type Draft = Record<Exclude<keyof PricingRules, "rounding">, string> & { rounding: PricingRounding };
const initialDraft: Draft = { markupPercent: "0", minimumProfitCny: "0", exchangeRateCnyPerUsd: "", domesticShippingReserveCny: "0", warehouseHandlingReserveCny: "0", afterSalesReserveCny: "0", rounding: "up_cent" };
const money = (amount: number, currency: "CNY" | "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(amount);
const formDraft = (rules: PricingRules | null): Draft => rules ? Object.fromEntries(Object.entries(rules).map(([key, value]) => [key, String(value)])) as Draft : { ...initialDraft };
function parsed(draft: Draft) {
  const decimal = (text: string) => /^\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text) : NaN;
  return parsePricingRules({ ...Object.fromEntries(Object.entries(draft).filter(([key]) => key !== "rounding").map(([key, value]) => [key, decimal(value)])), rounding: draft.rounding });
}

export function PricingSettings() {
  const readOnly = useAdminReadOnly(), canWrite = useAdminCanWrite();
  const [saved, setSaved] = useState<PricingConfiguration | null>(null);
  const [draft, setDraft] = useState<Draft>({ ...initialDraft });
  const [sampleCost, setSampleCost] = useState("42");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const rules = parsed(draft);
  const dirty = Boolean(saved && (rules ? JSON.stringify(rules) !== JSON.stringify(saved.rules) : JSON.stringify(draft) !== JSON.stringify(formDraft(saved.rules))));
  const preview = rules ? calculateDefaultPrice(/^\d+(?:\.\d{1,2})?$/.test(sampleCost.trim()) ? Number(sampleCost) : null, rules) : null;

  useEffect(() => {
    if (readOnly || !canWrite) return;
    let active = true;
    adminRequest<PricingConfiguration>("/settings/pricing")
      .then(config => { if (active) { setSaved(config); setDraft(formDraft(config.rules)); } })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load pricing rules."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [readOnly, canWrite]);
  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(current => ({ ...current, [key]: value })); setMessage(""); setError("");
  }
  async function reload() {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try { const config = await adminRequest<PricingConfiguration>("/settings/pricing"); setSaved(config); setDraft(formDraft(config.rules)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load pricing rules."); }
    finally { setBusy(false); setLoading(false); }
  }
  async function save() {
    if (!saved || !rules || busy || !dirty) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await adminRequest<PricingConfiguration>("/settings/pricing", { method: "PUT", body: JSON.stringify({ rules, version: saved.version }) });
      setSaved(result); setDraft(formDraft(result.rules)); setMessage("Pricing rules saved. New Printine imports will use these defaults where complete SKU costs are available.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save pricing rules."); }
    finally { setBusy(false); }
  }
  const field = (key: Exclude<keyof Draft, "rounding">, label: string, hint: string, step = "0.01") => <label className={styles.field} htmlFor={`pricing-${key}`}><span>{label}</span><div className={styles.inputUnit}><input id={`pricing-${key}`} className="input" type="number" inputMode="decimal" min={key === "exchangeRateCnyPerUsd" ? "0.000001" : "0"} max={key === "markupPercent" ? "10000" : "1000000"} step={step} required value={draft[key]} disabled={busy} onChange={event => change(key, event.target.value)} /><span>{key === "markupPercent" ? "%" : key === "exchangeRateCnyPerUsd" ? "CNY / USD" : "CNY"}</span></div><small>{hint}</small></label>;

  return <section className={styles.page}>
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className={`head ${styles.header}`}><div><h1>Default product pricing</h1><p className="muted">Set USD selling price defaults for new Printine product drafts.</p></div>{!readOnly && canWrite ? <button className="btn primary" disabled={loading || busy || !rules || !dirty} onClick={save}><Save size={15} />{busy ? "Saving…" : "Save pricing"}</button> : null}</div>
    {readOnly ? <DemoPrivateNotice title="Pricing rules are private">Sign in with a merchant account to manage pricing defaults.</DemoPrivateNotice> : !canWrite ? <div className="box">Owner or admin access is required to manage pricing rules.</div> : <>
      {error ? <div className="taxonomy-alert" role="alert">{error} <button className="btn" disabled={busy} onClick={reload}>Reload saved rules</button></div> : null}
      {message ? <p className="taxonomy-success" role="status">{message}</p> : null}
      {loading ? <div className="box">Loading pricing rules…</div> : saved ? <>
        <div className={styles.notice}>{saved.rules ? "Defaults are configured. Each new SKU is calculated separately; you can edit its generated USD price before publishing." : "Defaults are not configured. Enter your exchange rate and save to apply pricing to future imports."}</div>
        <div className={styles.layout}><div className={`box ${styles.card}`}>
          <h2>Profit and exchange rate</h2><div className={styles.fields}>
            {field("markupPercent", "Percentage markup", "Applied to the estimated SKU cost.")}
            {field("minimumProfitCny", "Minimum profit", "Used whenever it exceeds the percentage markup.")}
            {field("exchangeRateCnyPerUsd", "Exchange rate", "Your estimate of how many CNY equal USD 1. Up to 6 decimals.", "0.000001")}
            <label className={styles.field} htmlFor="pricing-rounding"><span>Price rounding</span><select id="pricing-rounding" value={draft.rounding} disabled={busy} onChange={event => change("rounding", event.target.value as PricingRounding)}><option value="up_cent">Round up to $0.01</option><option value="up_0_50">Round up to $0.50</option><option value="up_dollar">Round up to $1.00</option><option value="up_99">Round up to a price ending in .99</option></select><small>Rounds upward after conversion to USD.</small></label>
          </div>
          <div className={styles.divider}><h2>Additional cost reserves</h2><p className="muted">Optional merchant estimates per SKU. Use 0 for costs already included in the Printine SKU price. These reserves are never added to fulfillment payment quotations.</p></div>
          <div className={styles.fields}>
            {field("domesticShippingReserveCny", "Domestic shipping reserve", "Optional · set to 0 when included or not needed.")}
            {field("warehouseHandlingReserveCny", "Warehouse handling reserve", "Optional · set to 0 when included or not needed.")}
            {field("afterSalesReserveCny", "After-sales reserve", "Optional · set to 0 when not needed.")}
          </div>
          {!rules ? <p className={styles.validation} role="status">Enter non-negative amounts with up to 2 decimals, markup up to 10,000%, and a positive exchange rate. Amounts and rate must not exceed 1,000,000.</p> : null}
          <div className={styles.footer}><span className="muted">{dirty ? "Unsaved changes" : saved.updatedAt ? `Saved ${new Date(saved.updatedAt * 1000).toLocaleString("en-US")}` : "Not configured"}</span><button className="btn" disabled={busy} onClick={reload}>{dirty ? "Discard & reload" : "Reload saved rules"}</button></div>
        </div><aside className={`box ${styles.preview}`}><h2><Calculator size={17} aria-hidden="true" /> Live price preview</h2><label className={styles.field} htmlFor="pricing-sample-cost"><span>Example Printine SKU cost (CNY)</span><input id="pricing-sample-cost" className="input" inputMode="decimal" value={sampleCost} onChange={event => setSampleCost(event.target.value)} /><small>Preview only. This does not change a product.</small></label>
          {preview?.ok ? <><dl className={styles.breakdown}><div><dt>Printine SKU cost</dt><dd>{money(preview.skuCostCny, "CNY")}</dd></div><div><dt>Additional reserves</dt><dd>{money(preview.reservesCny, "CNY")}</dd></div><div><dt>Estimated cost</dt><dd>{money(preview.estimatedCostCny, "CNY")}</dd></div><div><dt>Profit</dt><dd>{money(preview.profitCny, "CNY")}</dd></div><div><dt>Selling price in CNY</dt><dd>{money(preview.sellingPriceCny, "CNY")}</dd></div><div><dt>USD before rounding</dt><dd>{money(preview.unroundedUsd, "USD")}</dd></div></dl><div className={styles.result}><span>Default selling price</span><strong>{money(preview.priceCents / 100, "USD")}</strong></div></> : <p className={styles.validation}>{preview && !preview.ok ? preview.reason : "Complete the rules to calculate a preview."}</p>}
          <p className={styles.formula}>Cost + max(cost × markup, minimum profit), divided by the exchange rate, then rounded upward.</p>
        </aside></div>
        <div className={`box ${styles.scope}`}><h2>How defaults apply</h2><p>New Model drafts use each SKU’s published CNY catalog price as your source cost. Internal supplier costs are never used. Missing or non-CNY costs leave the selling price blank for manual review.</p><p>Design Work defaults remain unavailable until Printine supplies complete designer-inclusive SKU costs. The associated Model’s price cannot confirm designer fees; enter a confirmed selling price manually.</p><p>Products stay in draft. Existing merchant prices, template upgrades, manual products, order prices and customer checkout keep their current behavior.</p></div>
      </> : !error ? <button className="btn" onClick={reload} disabled={busy}>Load pricing rules</button> : null}
    </>}
  </section>;
}
