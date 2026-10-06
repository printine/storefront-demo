"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Address } from "@/lib/types";

type Props = { orderId: string; initialAddress: Address; addressUpdatedAt: number | null; lockedForPrintine?: boolean };

export default function ShippingAddressEditor({ orderId, initialAddress, addressUpdatedAt, lockedForPrintine = false }: Props) {
  const router = useRouter();
  const [address, setAddress] = useState(initialAddress);
  const [draft, setDraft] = useState(initialAddress);
  const [updatedAt, setUpdatedAt] = useState(addressUpdatedAt);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function change(field: keyof Address, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ address: draft }),
      });
      const result = await response.json() as { address?: Address; addressUpdatedAt?: number; error?: string };
      if (!response.ok || !result.address) throw new Error(result.error || "Address could not be saved.");
      setAddress(result.address); setDraft(result.address); setUpdatedAt(result.addressUpdatedAt ?? null);
      setEditing(false); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Address could not be saved."); }
    finally { setSaving(false); }
  }

  return <div className="box order-address">
    <div className="order-address__head"><h3>Shipping address</h3>{!editing && !lockedForPrintine && <button className="btn" type="button" onClick={() => { setDraft(address); setError(""); setEditing(true); }}>Edit</button>}</div>
    {lockedForPrintine && <p className="order-address__note">Frozen for Printine fulfillment. Contact fulfillment support to change this POD delivery address.</p>}
    {editing ? <form onSubmit={save}>
      <div className="order-address__fields">
        {([["firstName", "First name"], ["lastName", "Last name"], ["phone", "Phone"], ["address1", "Address"], ["address2", "Apartment / suite"], ["city", "City"], ["state", "State / province"], ["postal", "Postal code"], ["country", "Country / region"]] as const).map(([field, label]) => <label key={field}>{label}<input value={draft[field] ?? ""} onChange={(event) => change(field, event.target.value)} required={["firstName", "lastName", "address1", "city", "postal", "country"].includes(field)} maxLength={field === "postal" ? 30 : field === "phone" ? 50 : field === "address1" || field === "address2" ? 180 : 100} /></label>)}
      </div>
      <p className="order-address__note">Changes this order only. The shipping charge already recorded on the order will not be recalculated.</p>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="order-address__actions"><button className="btn primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save address"}</button><button className="btn" type="button" disabled={saving} onClick={() => { setEditing(false); setError(""); }}>Cancel</button></div>
    </form> : <>
      <p>{address.firstName} {address.lastName}<br />{address.address1}{address.address2 ? `, ${address.address2}` : ""}<br />{address.city}, {address.state} {address.postal}<br />{address.country}{address.phone ? <><br />{address.phone}</> : null}</p>
      {updatedAt && <small className="order-address__updated">Updated {new Date(updatedAt * 1000).toLocaleString()}</small>}
    </>}
  </div>;
}
