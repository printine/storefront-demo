"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, CircleHelp, CloudOff, Link2, LoaderCircle, RefreshCw, Wallet } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import { refreshSidebarWalletBalance } from "@/lib/admin/sidebar-wallet";
import { filterWalletTransactions, formatWalletMinor, formatWalletTimestamp, mergeWalletTransactions, paginateWalletTransactions, WALLET_TRANSACTION_TYPES, walletEnvironmentLabel, type WalletFilters, type WalletTransaction, type WalletTransactionPage } from "@/lib/printine-wallet";
import { DemoPrivateNotice, useAdminCanWrite, useAdminReadOnly } from "./AdminAccess";

type Connection = { connected: boolean; environment?: string; appId?: string; workspaceId?: string };
type Account = {
  balance: { account_id: string; account_name: string; environment: "development"; balance_minor: number; reserved_minor: number | null; available_minor: number | null; currency: string; version: number; updated_at: string };
  identity: { appId: string; workspaceId: string; environment: string };
  refreshedAt: string;
  transactions: WalletTransactionPage | null;
  transactionsError: string | null;
};
const HISTORY_BATCH_PAGES = 10;
const identityKey = (account: Account) => JSON.stringify([account.identity.appId, account.identity.workspaceId, account.identity.environment, account.balance.account_id]);

export function PrintineAccount() {
  const readOnly = useAdminReadOnly();
  const canWrite = useAdminCanWrite();
  if (readOnly) return <><WalletHeader /><DemoPrivateNotice title="Private wallet information">Account balances and transactions are private. This demo does not query or modify the Printine account.</DemoPrivateNotice></>;
  if (!canWrite) return <><WalletHeader /><WalletState icon={<Wallet size={22} />} title="Wallet access is restricted"><p>Owner or admin access is required to view fulfillment balances and transactions.</p></WalletState></>;
  return <PrivatePrintineAccount />;
}

function WalletHeader({ children }: { children?: ReactNode }) {
  return <header className="wallet-header">
    <div className="wallet-heading"><span className="wallet-heading-icon"><Wallet size={21} aria-hidden="true" /></span><div><h1>Printine Wallet</h1><p className="muted">Fulfillment account balance and transaction history.</p></div></div>
    {children ? <div className="wallet-header-actions">{children}</div> : null}
  </header>;
}

function WalletState({ icon, title, children, status = "default" }: { icon: ReactNode; title: string; children: ReactNode; status?: "default" | "error" | "loading" }) {
  return <section className={`box wallet-state wallet-state--${status}`} role={status === "error" ? "alert" : status === "loading" ? "status" : undefined}>
    <span className="wallet-state-icon" aria-hidden="true">{icon}</span><div className="wallet-state-body"><h2>{title}</h2>{children}</div>
  </section>;
}

function PrivatePrintineAccount() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [data, setData] = useState<Account | null>(null);
  const [items, setItems] = useState<WalletTransaction[]>([]);
  const [filters, setFilters] = useState<WalletFilters>({ from: "", to: "", type: "" });
  const [page, setPage] = useState(1);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [limitReached, setLimitReached] = useState(false);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const request = useRef(0);
  const abort = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async (startPage: number, account: Account, revision: number, signal: AbortSignal) => {
    setHistoryLoading(true);
    setHistoryError("");
    let pending = startPage;
    try {
      for (let offset = 0; offset < HISTORY_BATCH_PAGES; offset++) {
        const next = await adminRequest<Account>(`/printine/fulfillment?page=${pending}`, { signal });
        if (revision !== request.current) return;
        if (identityKey(next) !== identityKey(account)) throw new Error("The connected account changed. Refresh the wallet before loading more history.");
        if (next.transactionsError || !next.transactions) throw new Error(next.transactionsError || "Transaction access is not enabled for this App key.");
        setItems(previous => mergeWalletTransactions(previous, next.transactions!.items));
        setLimitReached(next.transactions.limitReached);
        pending = next.transactions.page + 1;
        setNextPage(next.transactions.hasMore ? pending : null);
        if (!next.transactions.hasMore) return;
      }
    } catch (cause) {
      if (revision === request.current && !signal.aborted) {
        setHistoryError(cause instanceof Error ? cause.message : "Could not load older transactions.");
        setNextPage(pending);
      }
    } finally {
      if (revision === request.current) setHistoryLoading(false);
    }
  }, []);

  const load = useCallback(() => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const revision = ++request.current;
    return adminRequest<Connection>("/printine/connection", { signal: controller.signal }).then(async status => {
      if (revision !== request.current) return;
      setConnection(status);
      if (!status.connected || status.environment !== "development") return;
      const next = await adminRequest<Account>("/printine/fulfillment?page=1", { signal: controller.signal });
      if (revision !== request.current) return;
      if (next.identity.appId !== status.appId || next.identity.workspaceId !== status.workspaceId || next.identity.environment !== status.environment) throw new Error("The API connection changed. Refresh the wallet to load the current account.");
      refreshSidebarWalletBalance();
      setData(next); setItems(next.transactions?.items ?? []); setHistoryError(next.transactionsError || ""); setLimitReached(next.transactions?.limitReached ?? false); setLoading(false);
      if (next.transactions?.hasMore) {
        setNextPage(2);
        await loadHistory(2, next, revision, controller.signal);
      }
    }).catch(cause => {
      if (revision === request.current && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the fulfillment wallet.");
    }).finally(() => {
      if (revision === request.current) setLoading(false);
    });
  }, [loadHistory]);

  useEffect(() => {
    void load();
    const revisionRef = request;
    const abortRef = abort;
    return () => { revisionRef.current++; abortRef.current?.abort(); };
  }, [load]);

  function refresh() {
    setLoading(true); setHistoryLoading(false); setData(null); setConnection(null); setItems([]); setNextPage(null); setError(""); setHistoryError(""); setLimitReached(false); setPage(1);
    void load();
  }

  function updateFilter(name: keyof WalletFilters, value: string) {
    setFilters(previous => ({ ...previous, [name]: value }));
    setPage(1);
  }

  const invalidDates = Boolean(filters.from && filters.to && filters.from > filters.to);
  const matches = useMemo(() => filterWalletTransactions(items, filters), [items, filters]);
  const result = paginateWalletTransactions(matches, page);
  const environment = walletEnvironmentLabel(connection?.environment);
  const environmentClass = !connection?.connected ? "neutral" : connection.environment === "development" ? "sandbox" : ["live", "production"].includes(connection.environment ?? "") ? "production" : "neutral";
  const complete = !nextPage && !historyLoading && !historyError && !limitReached;
  const balance = data?.balance;

  return <div className="wallet-content" aria-busy={loading}>
    <WalletHeader>
      <span className={`wallet-environment ${environmentClass}`}>{connection ? environment : loading ? "Loading…" : "Environment unavailable"}</span>
      <button className="btn" type="button" disabled={loading} onClick={refresh}><RefreshCw size={15} className={loading ? "wallet-refreshing" : undefined} aria-hidden="true" />{loading ? "Refreshing…" : "Refresh balance"}</button>
    </WalletHeader>
    {loading ? <WalletState status="loading" icon={<LoaderCircle size={22} className="wallet-refreshing" />} title="Loading your wallet"><p>Fetching your fulfillment balance and transaction history.</p></WalletState> : null}
    {!loading && connection && !connection.connected ? <WalletState icon={<Link2 size={22} />} title="Connect your Printine App"><p>Connect an App API key with fulfillment account access to view your balance and transactions.</p><div className="wallet-state-actions"><Link className="btn primary" href="/admin/settings/printine">Open API connection <ArrowUpRight size={14} aria-hidden="true" /></Link></div></WalletState> : null}
    {!loading && connection?.connected && connection.environment !== "development" ? <WalletState icon={<Wallet size={22} />} title={`${environment} wallet unavailable`}><p>The connected App uses {environment}. The current fulfillment platform only provides wallet access in Sandbox.</p><p className="wallet-state-hint">Connect a Sandbox App key to view its separate fulfillment account.</p><div className="wallet-state-actions"><Link className="btn" href="/admin/settings/printine">Manage API connection <ArrowUpRight size={14} aria-hidden="true" /></Link></div></WalletState> : null}
    {!loading && error ? <WalletState status="error" icon={<CloudOff size={22} />} title="Unable to load wallet"><p>{error}</p><p className="wallet-state-hint">Try again in a moment, or check the API connection used by this store.</p><div className="wallet-state-actions"><button type="button" className="btn primary" onClick={refresh}><RefreshCw size={14} aria-hidden="true" /> Try again</button><Link className="btn" href="/admin/settings/printine">Check API connection <ArrowUpRight size={14} aria-hidden="true" /></Link></div></WalletState> : null}
    {balance && data ? <>
      <div className="wallet-account-label"><span className="wallet-account-dot" aria-hidden="true" /><span className="wallet-account-name">{balance.account_name}</span><span className="wallet-account-currency">{balance.currency}</span></div>
      <div className="wallet-summary"><div className="box wallet-summary-available"><span className="muted">Available balance</span><strong className="wallet-summary__value">{formatWalletMinor(balance.available_minor, balance.currency)}</strong></div><div className="box"><span className="muted">Reserved balance</span><strong className="wallet-summary__value">{formatWalletMinor(balance.reserved_minor, balance.currency)}</strong></div><div className="box"><span className="muted">Total balance</span><strong className="wallet-summary__value">{formatWalletMinor(balance.balance_minor, balance.currency)}</strong></div></div>
      <p className="muted wallet-refresh-meta">Last refreshed: {formatWalletTimestamp(data.refreshedAt)} · Balance updated by Printine: {formatWalletTimestamp(balance.updated_at)}</p>
      <section className="box wallet-history" aria-label="Transaction history">
        <div className="wallet-history-heading"><h2>Transaction history</h2><span className="muted">{balance.currency} · Dates in UTC</span></div>
        <div className="wallet-filters"><div className="wallet-filter"><label htmlFor="wallet-from">From date</label><input className="input" type="date" id="wallet-from" value={filters.from} max={filters.to || undefined} onChange={event => updateFilter("from", event.target.value)} /></div><div className="wallet-filter"><label htmlFor="wallet-to">To date</label><input className="input" type="date" id="wallet-to" value={filters.to} min={filters.from || undefined} onChange={event => updateFilter("to", event.target.value)} /></div><div className="wallet-filter"><label htmlFor="wallet-type">Transaction type</label><select id="wallet-type" value={filters.type} onChange={event => updateFilter("type", event.target.value)}><option value="">All types</option>{Object.entries(WALLET_TRANSACTION_TYPES).map(([type, value]) => <option key={type} value={type}>{value.label}</option>)}</select></div>{filters.from || filters.to || filters.type ? <button type="button" className="btn" onClick={() => { setFilters({ from: "", to: "", type: "" }); setPage(1); }}>Clear filters</button> : null}</div>
        {invalidDates ? <p className="err" role="alert">From date must be on or before To date.</p> : null}
        <div className="wallet-history-status" role="status">{historyLoading ? `Loading older history… ${items.length} transactions loaded. Filters apply as history loads.` : nextPage ? `Showing matches from ${items.length} loaded transactions. Load older history to include earlier dates and transactions.` : limitReached ? "The authorized history limit was reached. Earlier transactions may be unavailable." : data.transactions ? `${items.length} authorized transactions loaded.` : "Transaction access is not enabled for this App key."}</div>
        {historyError ? <p className="err" role="alert">{historyError}</p> : null}
        <div className="table-scroll"><table className="wallet-table"><thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Amount</th><th>Balance after</th></tr></thead><tbody>{!invalidDates && result.items.map(item => <tr key={item.id}><td>{formatWalletTimestamp(item.created_at)}</td><td>{WALLET_TRANSACTION_TYPES[item.type].label}</td><td>{item.description}</td><td>{item.amount_minor > 0 ? "+" : ""}{formatWalletMinor(item.amount_minor, item.currency)}</td><td>{formatWalletMinor(item.balance_after_minor, item.currency)}</td></tr>)}{(invalidDates || !result.items.length) ? <tr><td colSpan={5} className="empty-table">{invalidDates ? "Choose a valid date range." : historyLoading ? "Searching loaded history…" : !data.transactions ? "Transaction history unavailable." : complete ? "No transactions match these filters." : "No matching transactions in loaded history. Load older history to continue."}</td></tr> : null}</tbody></table></div>
        <div className="wallet-pagination"><span className="muted">{invalidDates ? "Invalid date range" : `${result.total} ${complete ? "matching" : "loaded matches"} · Page ${result.page} of ${result.pages}`}</span><div><button type="button" className="btn" disabled={invalidDates || result.page <= 1} onClick={() => setPage(result.page - 1)}>Previous</button><button type="button" className="btn" disabled={invalidDates || result.page >= result.pages} onClick={() => setPage(result.page + 1)}>Next</button></div></div>
        {nextPage ? <button type="button" className="btn" disabled={historyLoading} onClick={() => { if (abort.current) void loadHistory(nextPage, data, request.current, abort.current.signal); }}>{historyLoading ? "Loading older history…" : historyError ? "Retry loading history" : "Load older history"}</button> : null}
      </section>
    </> : null}
    {!loading && connection?.environment === "development" ? <p className="wallet-footnote"><CircleHelp size={13} aria-hidden="true" /><span>Sandbox funds are simulated. This wallet is separate from developer subscription billing.</span></p> : null}
  </div>;
}
