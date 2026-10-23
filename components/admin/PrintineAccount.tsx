"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import { DemoPrivateNotice, useAdminReadOnly } from "./AdminAccess";

type Balance = {
  account_id: string;
  account_name: string;
  environment: "development";
  balance_minor: number;
  reserved_minor: number | null;
  available_minor: number | null;
  currency: string;
  version: number;
  updated_at: string;
};
type Transaction = { id: string; created_at: string; description: string; amount_minor: number; currency: string };
type Account = {
  balance: Balance;
  transactions: { items: Transaction[]; page: number; size: number } | null;
  transactionsError: string | null;
  webhook: { configured: boolean; path: string };
};

function formatMinor(amount: number, currency: string) {
  const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(amount / 10 ** digits);
}

function formatUpdatedAt(value: string) {
  const utc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  return `${new Date(utc).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}

export function PrintineAccount() {
  return useAdminReadOnly() ? <DemoPrivateNotice title="Printine fulfillment balance">Account balances and transactions are private. This demo does not query or modify the Printine account.</DemoPrivateNotice> : <PrivatePrintineAccount />;
}

function PrivatePrintineAccount() {
  const [data, setData] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await adminRequest<Account>("/printine/fulfillment");
      setData(next);
    } catch (cause) {
      setData(null);
      setError(cause instanceof Error ? cause.message : "Could not load the fulfillment balance.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void adminRequest<Account>("/printine/fulfillment")
      .then((next) => { if (active) setData(next); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load the fulfillment balance."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return <div className="box printine-account">
    <div className="printine-account__head"><div><h3>Printine fulfillment balance</h3><p className="muted">Balance for this App&apos;s bound Sandbox account, read from Printine.</p></div><button className="btn" type="button" disabled={loading} onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" /> {loading ? "Refreshing…" : "Refresh balance"}</button></div>
    {data ? <div className="printine-account__balance"><span>{data.balance.account_name} · Sandbox · available balance</span><strong>{data.balance.available_minor == null ? "Unavailable" : formatMinor(data.balance.available_minor, data.balance.currency)}</strong><small>Total {formatMinor(data.balance.balance_minor, data.balance.currency)} · Reserved {data.balance.reserved_minor == null ? "Unavailable" : formatMinor(data.balance.reserved_minor, data.balance.currency)}</small><small>Updated by Printine {formatUpdatedAt(data.balance.updated_at)} · Version {data.balance.version}</small></div> : loading ? <p className="muted" role="status">Loading balance…</p> : null}
    {error ? <p className="err" role="alert">{error}</p> : null}
    {data ? <div className="printine-account__transactions"><h4>Recent authorized transactions</h4>{data.transactions?.items.length ? <ul>{data.transactions.items.map((item) => <li key={item.id}><span>{item.description}</span><strong>{Number.isSafeInteger(item.amount_minor) ? formatMinor(item.amount_minor, item.currency) : "Amount unavailable"}</strong><small>{item.created_at}</small></li>)}</ul> : <p className="muted">{data.transactionsError || (data.transactions ? "No transactions yet." : "Transaction access is not enabled for this App key.")}</p>}</div> : null}

  </div>;
}
