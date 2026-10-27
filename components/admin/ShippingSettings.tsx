"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { COUNTRIES, countryName } from "@/lib/countries";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import type { ShippingConfig, ShippingOption, ShippingZone } from "@/lib/server/shipping";

type RemoveTarget = { zoneId: string; optionId?: string; name: string };
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID()}`;
const price = (cents: number) => (cents / 100).toFixed(2);

function MoneyInput({ valueCents, optional = false, disabled, onCommit }: {
  valueCents: number | null; optional?: boolean; disabled: boolean; onCommit: (cents: number | null) => void;
}) {
  const [entry, setEntry] = useState(valueCents === null ? "" : price(valueCents));
  function commit() {
    if (optional && entry.trim() === "") { onCommit(null); return; }
    const amount = Number(entry);
    const cents = Number.isFinite(amount) && amount >= 0 && amount <= 1_000_000 ? Math.round(amount * 100) : valueCents;
    setEntry(cents === null ? "" : price(cents));
    onCommit(cents);
  }
  return <input className="input" type="number" min="0" max="1000000" step="0.01" placeholder={optional ? "No threshold" : undefined}
    value={entry} disabled={disabled} onChange={(event) => setEntry(event.target.value)} onBlur={commit} />;
}

export function ShippingSettings() {
  const [draft, setDraft] = useState<ShippingConfig | null>(null);
  const [saved, setSaved] = useState<ShippingConfig | null>(null);
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [countryZoneId, setCountryZoneId] = useState<string | null>(null);
  const [countrySearch, setCountrySearch] = useState("");
  const [removeTarget, setRemoveTarget] = useState<RemoveTarget | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const canEdit = actor?.role === "owner" || actor?.role === "admin";
  const dirty = draft && saved && JSON.stringify(draft) !== JSON.stringify(saved);

  useEffect(() => {
    let active = true;
    Promise.all([adminRequest<ShippingConfig>("/shipping"), adminRequest<{ user: SessionUser }>("/me")])
      .then(([config, session]) => { if (active) { setDraft(config); setSaved(structuredClone(config)); setActor(session.user); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load shipping settings."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function updateZone(id: string, patch: Partial<ShippingZone>) {
    setDraft((current) => current && { ...current, zones: current.zones.map((zone) => zone.id === id ? { ...zone, ...patch } : zone) });
    setMessage("");
  }

  function updateOption(zoneId: string, optionId: string, patch: Partial<ShippingOption>) {
    setDraft((current) => current && { ...current, zones: current.zones.map((zone) => zone.id === zoneId ? {
      ...zone, options: zone.options.map((option) => option.id === optionId ? { ...option, ...patch } : option),
    } : zone) });
    setMessage("");
  }

  function addZone() {
    const id = newId("zone");
    setDraft((current) => current && { ...current, zones: [...current.zones, { id, name: "New shipping zone", active: false, countries: [], options: [] }] });
    setMessage("");
  }

  function addOption(zoneId: string) {
    const option: ShippingOption = { id: newId("option"), name: "Standard", serviceCode: "demo-standard", active: true,
      priceCents: 0, freeOverCents: null, minDays: 5, maxDays: 10 };
    setDraft((current) => current && { ...current, zones: current.zones.map((zone) => zone.id === zoneId ? { ...zone, options: [...zone.options, option] } : zone) });
    setMessage("");
  }

  function toggleCountry(zoneId: string, code: string) {
    if (!draft) return;
    const belongs = draft.zones.find((zone) => zone.countries.includes(code));
    if (belongs && belongs.id !== zoneId) { setError(`${countryName(code)} is already in ${belongs.name}. Remove it there first.`); return; }
    setError("");
    setDraft({ ...draft, zones: draft.zones.map((zone) => zone.id === zoneId ? {
      ...zone, countries: zone.countries.includes(code) ? zone.countries.filter((item) => item !== code) : [...zone.countries, code],
    } : zone) });
    setMessage("");
  }

  function removeConfirmed() {
    if (!removeTarget || !draft || confirmName !== removeTarget.name) return;
    setDraft({ ...draft, zones: removeTarget.optionId ? draft.zones.map((zone) => zone.id === removeTarget.zoneId ? {
      ...zone, options: zone.options.filter((option) => option.id !== removeTarget.optionId),
    } : zone) : draft.zones.filter((zone) => zone.id !== removeTarget.zoneId) });
    setRemoveTarget(null); setConfirmName(""); setMessage("");
  }

  async function save() {
    if (!draft || !canEdit || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await adminRequest<ShippingConfig>("/shipping", { method: "PUT", body: JSON.stringify(draft) });
      setDraft(result); setSaved(structuredClone(result)); setMessage("Shipping settings published.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save shipping settings."); }
    finally { setBusy(false); }
  }

  const selectedZone = draft?.zones.find((zone) => zone.id === countryZoneId);
  const countryMatches = COUNTRIES.filter((country) => `${country.name} ${country.code}`.toLowerCase().includes(countrySearch.trim().toLowerCase()));

  return <section className="shipping-settings-page">
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className="head"><div><div className="eyebrow">SETTINGS <span>·</span> SHIPPING</div><h1>Shipping and delivery</h1><div className="muted">Control checkout destinations, delivery choices, and customer prices.</div></div>
      <div className="shipping-head-actions">{canEdit ? <button className="btn primary" onClick={save} disabled={!dirty || busy}>{busy ? "Publishing…" : "Publish changes"}</button> : null}</div></div>
    <div className="shipping-info-note">Demo shipping rules are stored locally in SQLite. Fulfillment service codes are placeholders until a Printine API connection is configured. Prices are in USD.</div>
    {error ? <p className="taxonomy-alert" role="alert">{error}</p> : null}{message ? <p className="taxonomy-success" role="status">{message}</p> : null}
    {loading ? <div className="panel shipping-loading">Loading shipping rules…</div> : null}
    {!loading && draft ? <>
      <div className="shipping-summary"><div><b>{draft.zones.filter((zone) => zone.active).length}</b><span>active zones</span></div><div><b>{draft.zones.filter((zone) => zone.active).flatMap((zone) => zone.countries).length}</b><span>open countries</span></div><div><b>{draft.zones.filter((zone) => zone.active).flatMap((zone) => zone.options.filter((option) => option.active)).length}</b><span>delivery methods</span></div></div>
      <div className="shipping-zone-heading"><div><h2>Shipping zones</h2><p className="muted">A country belongs to one zone. Only active zones with active methods appear at checkout.</p></div>{canEdit ? <button className="btn" onClick={addZone}>+ Add zone</button> : null}</div>
      <div className="shipping-zones">{draft.zones.map((zone) => <article className="box shipping-zone" key={zone.id}>
        <div className="shipping-zone-top"><div className="field"><label htmlFor={`zone-${zone.id}`}>Zone name</label><input id={`zone-${zone.id}`} className="input" value={zone.name} maxLength={80} disabled={!canEdit || busy} onChange={(event) => updateZone(zone.id, { name: event.target.value })} /></div><label className="shipping-toggle"><input type="checkbox" checked={zone.active} disabled={!canEdit || busy} onChange={(event) => updateZone(zone.id, { active: event.target.checked })} />{zone.active ? "Active" : "Inactive"}</label>{canEdit ? <button className="shipping-remove" type="button" onClick={() => { setRemoveTarget({ zoneId: zone.id, name: zone.name }); setConfirmName(""); }}>Remove zone</button> : null}</div>
        <div className="shipping-country-head"><strong>Countries / regions</strong>{canEdit ? <button className="btn" onClick={() => { setCountryZoneId(zone.id); setCountrySearch(""); }}>Choose countries</button> : null}</div>
        <div className="shipping-country-chips">{zone.countries.length ? zone.countries.map((code) => <span key={code}>{countryName(code)}{canEdit ? <button type="button" aria-label={`Remove ${countryName(code)}`} onClick={() => toggleCountry(zone.id, code)}>×</button> : null}</span>) : <em>No countries selected</em>}</div>
        <div className="shipping-method-heading"><strong>Delivery methods</strong>{canEdit ? <button className="btn" onClick={() => addOption(zone.id)}>+ Add method</button> : null}</div>
        {zone.options.length ? <div className="shipping-methods">{zone.options.map((option) => <div className="shipping-method" key={option.id}>
          <div className="shipping-method-top"><label className="shipping-toggle"><input type="checkbox" checked={option.active} disabled={!canEdit || busy} onChange={(event) => updateOption(zone.id, option.id, { active: event.target.checked })} />{option.active ? "Enabled" : "Disabled"}</label>{canEdit ? <button className="shipping-remove" type="button" onClick={() => { setRemoveTarget({ zoneId: zone.id, optionId: option.id, name: option.name }); setConfirmName(""); }}>Remove method</button> : null}</div>
          <div className="shipping-method-grid"><div className="field"><label>Customer label</label><input className="input" value={option.name} maxLength={80} disabled={!canEdit || busy} onChange={(event) => updateOption(zone.id, option.id, { name: event.target.value })} /></div><div className="field"><label>Fulfillment code</label><input className="input" value={option.serviceCode} maxLength={80} disabled={!canEdit || busy} onChange={(event) => updateOption(zone.id, option.id, { serviceCode: event.target.value })} /></div><div className="field"><label>Price (USD)</label><MoneyInput key={`${option.id}-${saved?.version}-price`} valueCents={option.priceCents} disabled={!canEdit || busy} onCommit={(cents) => updateOption(zone.id, option.id, { priceCents: cents ?? 0 })} /></div><div className="field"><label>Free from (USD)</label><MoneyInput key={`${option.id}-${saved?.version}-free`} valueCents={option.freeOverCents} optional disabled={!canEdit || busy} onCommit={(cents) => updateOption(zone.id, option.id, { freeOverCents: cents })} /></div><div className="field"><label>Min transit days</label><input className="input" type="number" min="1" max="365" value={option.minDays} disabled={!canEdit || busy} onChange={(event) => updateOption(zone.id, option.id, { minDays: Number(event.target.value) })} /></div><div className="field"><label>Max transit days</label><input className="input" type="number" min="1" max="365" value={option.maxDays} disabled={!canEdit || busy} onChange={(event) => updateOption(zone.id, option.id, { maxDays: Number(event.target.value) })} /></div></div>
        </div>)}</div> : <p className="muted">Add a delivery method before activating this zone.</p>}
      </article>)}</div>
      {canEdit ? <div className="shipping-bottom-save"><span className="muted">{dirty ? "Unpublished changes" : "All changes published"}</span><button className="btn primary" onClick={save} disabled={!dirty || busy}>{busy ? "Publishing…" : "Publish changes"}</button></div> : null}
    </> : null}
    {selectedZone ? <div className="modal show" role="dialog" aria-modal="true" aria-label={`Countries for ${selectedZone.name}`}><div className="modalbox shipping-country-dialog"><div className="shipping-dialog-head"><div><h2>Countries for {selectedZone.name}</h2><p className="muted">Choose every destination this zone can serve.</p></div><button className="btn" onClick={() => setCountryZoneId(null)}>Done</button></div><input className="input" type="search" value={countrySearch} onChange={(event) => setCountrySearch(event.target.value)} placeholder="Search country or code" aria-label="Search countries" /><div className="shipping-country-list">{countryMatches.map((country) => { const owner = draft?.zones.find((zone) => zone.countries.includes(country.code)); return <label key={country.code} className={owner && owner.id !== selectedZone.id ? "unavailable" : ""}><input type="checkbox" checked={selectedZone.countries.includes(country.code)} disabled={Boolean(owner && owner.id !== selectedZone.id)} onChange={() => toggleCountry(selectedZone.id, country.code)} /><span>{country.name}</span><small>{owner && owner.id !== selectedZone.id ? `In ${owner.name}` : country.code}</small></label>; })}</div></div></div> : null}
    {removeTarget ? <div className="modal show" role="dialog" aria-modal="true" aria-label="Confirm removal"><div className="modalbox taxonomy-delete-dialog"><h2>Remove {removeTarget.optionId ? "method" : "zone"}?</h2><p>Type <strong>{removeTarget.name}</strong> to remove it from your draft. Publish changes to update checkout.</p><div className="field"><label htmlFor="shipping-confirm-name">Exact name</label><input id="shipping-confirm-name" className="input" value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" /></div><div className="taxonomy-form-actions"><button className="btn" onClick={() => setRemoveTarget(null)}>Cancel</button><button className="btn taxonomy-danger" disabled={confirmName !== removeTarget.name} onClick={removeConfirmed}>Remove</button></div></div></div> : null}
  </section>;
}
