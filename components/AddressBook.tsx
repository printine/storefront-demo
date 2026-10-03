"use client";

import { useEffect, useState } from "react";
import { createAddress, deleteAddress, listAddresses, updateAddress } from "@/lib/customer-addresses";
import { COUNTRIES, countryName, normalizeCountryCode } from "@/lib/countries";
import type { Address, CustomerProfile } from "@/lib/types";

type Draft = Omit<Address, "id">;

function blankAddress(profile: CustomerProfile): Draft {
  return {
    firstName: profile.firstName,
    lastName: profile.lastName,
    phone: profile.phone,
    country: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    postal: "",
    isDefault: false,
  };
}

export function AddressBook({ profile }: { profile: CustomerProfile }) {
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => blankAddress(profile));
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    listAddresses()
      .then((result) => { if (active) setAddresses(result); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load addresses."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function startCreate() {
    setEditingId(null); setDraft(blankAddress(profile)); setShowForm(true); setError(""); setMessage("");
  }

  function startEdit(address: Address) {
    setEditingId(address.id); setDraft({ ...address, country: normalizeCountryCode(address.country) ?? "" }); setShowForm(true); setError(""); setMessage("");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      if (editingId) await updateAddress(editingId, draft);
      else await createAddress(draft);
      setAddresses(await listAddresses());
      setShowForm(false); setEditingId(null);
      setMessage(editingId ? "Address updated." : "Address added.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save address."); }
    finally { setBusy(false); }
  }

  async function makeDefault(id: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      await updateAddress(id, { isDefault: true });
      setAddresses(await listAddresses());
      setMessage("Default address updated.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update default address."); }
    finally { setBusy(false); }
  }

  async function remove(address: Address) {
    if (!window.confirm(`Delete the address at ${address.address1}?`)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await deleteAddress(address.id);
      setAddresses(await listAddresses());
      if (editingId === address.id) { setShowForm(false); setEditingId(null); }
      setMessage("Address deleted.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to delete address."); }
    finally { setBusy(false); }
  }

  return <section className="address-section" aria-label="Saved addresses">
    <div className="address-section-head">
      <div><h2>Saved addresses</h2><p className="muted">Your addresses are saved to your account. Your default address appears first at checkout.</p></div>
      {!showForm ? <button className="btn dark" type="button" onClick={startCreate} disabled={busy}>+ Add address</button> : null}
    </div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {message ? <p className="address-success" role="status">{message}</p> : null}
    {loading ? <p className="muted">Loading addresses…</p> : null}
    {!loading && addresses.length === 0 && !showForm ? <div className="address-empty"><span aria-hidden="true">⌂</span><h3>No addresses yet</h3><p className="muted">Add a shipping address to make your next checkout faster.</p><button className="btn dark" type="button" onClick={startCreate}>Add your first address</button></div> : null}
    {!loading && addresses.length > 0 ? <div className="address-grid">{addresses.map((address) => <article className={`address-card ${address.isDefault ? "is-default" : ""}`} key={address.id}>
      <div className="address-card-top"><strong>{address.firstName} {address.lastName}</strong>{address.isDefault ? <span className="address-default-badge">Default</span> : null}</div>
      <p>{address.address1}{address.address2 ? <><br />{address.address2}</> : null}<br />{address.city}{address.state ? `, ${address.state}` : ""} {address.postal}<br />{countryName(address.country)}</p>
      {address.phone ? <p className="muted address-phone">{address.phone}</p> : null}
      <div className="address-actions"><button className="btn" type="button" disabled={busy} onClick={() => startEdit(address)}>Edit</button>{!address.isDefault ? <button className="btn" type="button" disabled={busy} onClick={() => makeDefault(address.id)}>Set as default</button> : null}<button className="btn address-delete" type="button" disabled={busy} onClick={() => remove(address)}>Delete</button></div>
    </article>)}</div> : null}
    {showForm ? <form className="address-form" onSubmit={save}>
      <div className="address-form-head"><h3>{editingId ? "Edit address" : "Add address"}</h3><button type="button" className="address-close" aria-label="Close address form" onClick={() => { setShowForm(false); setEditingId(null); setError(""); }}>×</button></div>
      <div className="two"><div className="field"><label htmlFor="addr-first">First name *</label><input id="addr-first" className="input" value={draft.firstName} maxLength={100} required autoComplete="given-name" onChange={(e) => setDraft({ ...draft, firstName: e.target.value })} /></div><div className="field"><label htmlFor="addr-last">Last name *</label><input id="addr-last" className="input" value={draft.lastName} maxLength={100} required autoComplete="family-name" onChange={(e) => setDraft({ ...draft, lastName: e.target.value })} /></div></div>
      <div className="field"><label htmlFor="addr-line1">Street address *</label><input id="addr-line1" className="input" value={draft.address1} maxLength={180} required autoComplete="address-line1" onChange={(e) => setDraft({ ...draft, address1: e.target.value })} /></div>
      <div className="field"><label htmlFor="addr-line2">Apartment, suite, etc. (optional)</label><input id="addr-line2" className="input" value={draft.address2 ?? ""} maxLength={180} autoComplete="address-line2" onChange={(e) => setDraft({ ...draft, address2: e.target.value })} /></div>
      <div className="two"><div className="field"><label htmlFor="addr-city">City *</label><input id="addr-city" className="input" value={draft.city} maxLength={100} required autoComplete="address-level2" onChange={(e) => setDraft({ ...draft, city: e.target.value })} /></div><div className="field"><label htmlFor="addr-state">State / province</label><input id="addr-state" className="input" value={draft.state} maxLength={100} autoComplete="address-level1" onChange={(e) => setDraft({ ...draft, state: e.target.value })} /></div></div>
      <div className="two"><div className="field"><label htmlFor="addr-postal">Postal code *</label><input id="addr-postal" className="input" value={draft.postal} maxLength={30} required autoComplete="postal-code" onChange={(e) => setDraft({ ...draft, postal: e.target.value })} /></div><div className="field"><label htmlFor="addr-country">Country / region *</label><select id="addr-country" className="input" value={draft.country} required autoComplete="country" onChange={(e) => setDraft({ ...draft, country: e.target.value })}><option value="">Select country / region</option>{COUNTRIES.map((country) => <option key={country.code} value={country.code}>{country.name}</option>)}</select></div></div>
      <div className="field"><label htmlFor="addr-phone">Phone (optional)</label><input id="addr-phone" className="input" type="tel" value={draft.phone} maxLength={50} autoComplete="tel" onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></div>
      {!editingId && addresses.length > 0 ? <label className="address-default-choice"><input type="checkbox" checked={draft.isDefault === true} onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })} /> Make this my default address</label> : null}
      <div className="address-form-actions"><button className="btn" type="button" onClick={() => { setShowForm(false); setEditingId(null); setError(""); }}>Cancel</button><button className="btn dark" type="submit" disabled={busy}>{busy ? "Saving…" : editingId ? "Save changes" : "Save address"}</button></div>
    </form> : null}
  </section>;
}
