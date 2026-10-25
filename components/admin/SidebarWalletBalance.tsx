"use client";

import { useEffect, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import { canReadSidebarWallet, clearSidebarWalletForSession, loadSidebarWalletBalance, subscribeSidebarWallet, type SidebarWalletSession, type SidebarWalletView } from "@/lib/admin/sidebar-wallet";
import { formatWalletMinor, formatWalletTimestamp, walletEnvironmentLabel } from "@/lib/printine-wallet";
import styles from "./SidebarWalletBalance.module.css";

export function SidebarWalletBalance({ session }: { session: SidebarWalletSession | null }) {
  useEffect(() => { clearSidebarWalletForSession(session); }, [session]);
  return canReadSidebarWallet(session) ? <PrivateSidebarWalletBalance key={session!.id} session={session!} /> : null;
}

function PrivateSidebarWalletBalance({ session }: { session: SidebarWalletSession }) {
  const [view, setView] = useState<SidebarWalletView>({ state: "loading", snapshot: null });
  useEffect(() => {
    let active = true, requestRevision = 0;
    let controller: AbortController | null = null;
    const refresh = async () => {
      controller?.abort();
      const next = new AbortController(); controller = next;
      const revision = ++requestRevision;
      const result = await loadSidebarWalletBalance(session, adminRequest, (environment, retained) => {
        if (active && revision === requestRevision && !retained) setView({ state: "loading", environment, snapshot: null });
      }, next.signal);
      if (active && revision === requestRevision && result) setView(result);
    };
    const refreshVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    const unsubscribe = subscribeSidebarWallet(kind => {
      if (kind === "clear") { controller?.abort(); requestRevision++; setView({ state: "loading", snapshot: null }); }
      refreshVisible();
    });
    void refresh();
    const timer = window.setInterval(refreshVisible, 60000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => { active = false; requestRevision++; controller?.abort(); unsubscribe(); window.clearInterval(timer); window.removeEventListener("focus", refreshVisible); document.removeEventListener("visibilitychange", refreshVisible); };
  }, [session]);
  const snapshot = view.snapshot;
  const environment = view.environment ? ["development", "production", "live"].includes(view.environment) ? walletEnvironmentLabel(view.environment) : "Unknown" : "";
  const environmentClass = view.environment === "development" ? styles.sandbox : ["production", "live"].includes(view.environment ?? "") ? styles.production : styles.neutral;
  const amount = snapshot ? formatWalletMinor(snapshot.availableMinor, snapshot.currency) : view.state === "loading" ? "Loading balance…" : view.state === "disconnected" ? "Not connected" : "Balance unavailable";
  const lastUpdated = snapshot ? `Last refreshed ${formatWalletTimestamp(snapshot.refreshedAt)}` : "";
  const title = [environment, snapshot ? `Available ${amount}` : amount, view.state === "stale" ? "Last known balance; refresh unavailable" : "", lastUpdated].filter(Boolean).join(" · ");
  return <span id="printine-sidebar-wallet-balance" className={styles.summary} title={title} aria-label={title}>
    <span className={styles.amountLine}><strong className={snapshot ? styles.amount : styles.unavailable}>{amount}</strong>{environment ? <span className={`${styles.environment} ${environmentClass}`}>{environment}</span> : null}</span>
    {snapshot ? <span className={`${styles.meta} ${view.state === "stale" ? styles.stale : ""}`}>{view.state === "stale" ? "Last known balance" : "Available balance"}<span className={styles.timestamp}> · {formatWalletTimestamp(snapshot.refreshedAt)}</span></span> : null}
  </span>;
}
